import 'server-only';

import { createHmac } from 'node:crypto';
import { lte, sql } from 'drizzle-orm';
import { headers } from 'next/headers';
import { getDb, schema } from '../db/client';
import { readDatabaseEnv } from '../env';

/**
 * Rate limiting for account creation.
 *
 * The counter lives in the account database, so it is shared across every
 * serverless instance and needs no service of its own: if the database is
 * reachable the limit works, and if it is not, no account could be created
 * anyway. (It used to be a separate Redis; when that disappeared, sign-up broke
 * with a healthy database.)
 *
 * Any failure reports the limiter as unavailable and account creation is
 * refused rather than proceeding unprotected — an identity system should fail
 * closed.
 */

const WINDOW_MINUTES = 10;
const MAX_ATTEMPTS = 5;

/**
 * Keeps environments that share a database from sharing counters. `VERCEL_ENV`
 * is the most precise signal when deployed; NODE_ENV is the local fallback.
 */
function environment(): string {
  return process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? 'development';
}

/**
 * Best-effort client identity for limiting. Behind Vercel the leftmost
 * x-forwarded-for entry is the real client.
 *
 * The address itself is never stored. A plain hash would not hide it, because
 * every IPv4 address can be tried in minutes, so the hash is keyed with the
 * connection string: a secret that is not in the database, nor in a backup of it.
 */
async function clientKey(): Promise<string> {
  const headerList = await headers();
  const address =
    headerList.get('x-forwarded-for')?.split(',')[0].trim() || headerList.get('x-real-ip') || 'unknown';
  return createHmac('sha256', readDatabaseEnv().url)
    .update(`signup:${environment()}:${address}`)
    .digest('hex');
}

export type RateLimitOutcome =
  | { allowed: true }
  | { allowed: false; reason: 'limited'; retryAfterSeconds: number }
  | { allowed: false; reason: 'unavailable' };

/** Counts one attempt for this key. A single statement, so parallel attempts cannot slip past. */
export async function countSignupAttempt(key: string): Promise<RateLimitOutcome> {
  const { signupLimits } = schema;
  const windowEnd = sql`now() + ${WINDOW_MINUTES} * interval '1 minute'`;
  const expired = sql`${signupLimits.resetsAt} <= now()`;

  const [row] = await getDb()
    .insert(signupLimits)
    .values({ key, attempts: 1, resetsAt: windowEnd })
    .onConflictDoUpdate({
      target: signupLimits.key,
      set: {
        attempts: sql`case when ${expired} then 1 else ${signupLimits.attempts} + 1 end`,
        resetsAt: sql`case when ${expired} then ${windowEnd} else ${signupLimits.resetsAt} end`,
      },
    })
    .returning({
      attempts: signupLimits.attempts,
      secondsLeft: sql<number>`ceil(extract(epoch from ${signupLimits.resetsAt} - now()))::int`,
    });

  if (row.attempts <= MAX_ATTEMPTS) return { allowed: true };
  return { allowed: false, reason: 'limited', retryAfterSeconds: Math.max(1, row.secondsLeft) };
}

export async function checkSignupRateLimit(): Promise<RateLimitOutcome> {
  try {
    const outcome = await countSignupAttempt(await clientKey());
    // Finished windows are useless; nothing else removes them.
    await getDb().delete(schema.signupLimits).where(lte(schema.signupLimits.resetsAt, sql`now()`));
    return outcome;
  } catch (error) {
    // Drizzle's own error is the query; what went wrong is its cause.
    console.error('[signup] rate limiter unavailable:', error instanceof Error ? (error.cause ?? error) : error);
    return { allowed: false, reason: 'unavailable' };
  }
}
