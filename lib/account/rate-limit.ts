import 'server-only';

import { createHmac } from 'node:crypto';
import { lte, sql } from 'drizzle-orm';
import { headers } from 'next/headers';
import { getDb, schema } from '../db/client';
import { readDatabaseEnv } from '../env';

/**
 * Rate limiting for invite requests and password sign-in.
 *
 * The counter lives in the account database, so it is shared across every
 * serverless instance and needs no service of its own: if the database is
 * reachable the limit works, and if it is not, no request could be stored
 * anyway. (It used to be a separate Redis; when that disappeared, sign-up broke
 * with a healthy database.)
 *
 * Any failure reports the limiter as unavailable and the request is
 * refused rather than proceeding unprotected — an identity system should fail
 * closed.
 */

const WINDOW_MINUTES = 10;
const MAX_ATTEMPTS = 5;
/** Sign-ins from one place. Room for a household and its typing mistakes. */
const MAX_LOGINS_HERE = 20;
/**
 * Sign-ins to one name, from anywhere. Loose on purpose: whoever fills it shuts the
 * owner's password out until the window ends, though not their passkey or Google.
 */
const MAX_LOGINS_FOR_NAME = 100;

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
async function clientKey(purpose: 'signup' | 'login'): Promise<string> {
  const headerList = await headers();
  const address =
    headerList.get('x-forwarded-for')?.split(',')[0].trim() || headerList.get('x-real-ip') || 'unknown';
  return keyed(`${purpose}:${environment()}:${address}`);
}

function keyed(value: string): string {
  return createHmac('sha256', readDatabaseEnv().url).update(value).digest('hex');
}

export type RateLimitOutcome =
  | { allowed: true }
  | { allowed: false; reason: 'limited'; retryAfterSeconds: number }
  | { allowed: false; reason: 'unavailable' };

/** Counts one attempt for this key. A single statement, so parallel attempts cannot slip past. */
export async function countAttempt(key: string, max: number): Promise<RateLimitOutcome> {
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

  if (row.attempts <= max) return { allowed: true };
  return { allowed: false, reason: 'limited', retryAfterSeconds: Math.max(1, row.secondsLeft) };
}

export const checkSignupRateLimit = () =>
  limited(async () => countAttempt(await clientKey('signup'), MAX_ATTEMPTS));

/** Counted before the password is looked at, so guesses sent all at once are counted too. */
export const checkLoginRateLimit = (name: string) =>
  limited(async () => {
    const here = await countAttempt(await clientKey('login'), MAX_LOGINS_HERE);
    if (!here.allowed) return here;
    const key = keyed(`login-name:${environment()}:${name.trim().toLowerCase()}`);
    return countAttempt(key, MAX_LOGINS_FOR_NAME);
  });

async function limited(count: () => Promise<RateLimitOutcome>): Promise<RateLimitOutcome> {
  try {
    const outcome = await count();
    // Finished windows are useless; nothing else removes them.
    await getDb().delete(schema.signupLimits).where(lte(schema.signupLimits.resetsAt, sql`now()`));
    return outcome;
  } catch (error) {
    // Drizzle's own error is the query; what went wrong is its cause.
    console.error('[account] rate limiter unavailable:', error instanceof Error ? (error.cause ?? error) : error);
    return { allowed: false, reason: 'unavailable' };
  }
}
