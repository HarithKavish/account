import { seal, snapshot, type Query } from './snapshot';

/** Also what the privacy page promises. */
export const KEEP_DAYS = 30;

export interface Store {
  list(options: { prefix: string; limit: number }): Promise<{ keys: unknown[] }>;
  put(key: string, value: Uint8Array, options: { expirationTtl: number; metadata: unknown }): Promise<void>;
}

export interface Job {
  query: Query;
  store: Store;
  recipient: string;
  tell: (subject: string, text: string) => Promise<unknown>;
}

/**
 * Runs every four hours. Supabase pauses a free project that gets too few requests, so each run
 * reads the database. The first run of a day also makes the backup; if it fails, the next one
 * tries again.
 */
export async function tick(job: Job, now: Date): Promise<string> {
  await job.query('select 1 from public.users limit 1');

  const key = `accounts/${now.toISOString().slice(0, 10)}.age`;
  if ((await job.store.list({ prefix: key, limit: 1 })).keys.length) return 'awake';

  const first = !(await job.store.list({ prefix: 'accounts/', limit: 1 })).keys.length;
  const { header, text } = await snapshot(job.query, now);
  await job.store.put(key, await seal(text, job.recipient), {
    expirationTtl: KEEP_DAYS * 24 * 60 * 60,
    metadata: header,
  });
  // Once, which also proves that a warning would arrive.
  if (first) await job.tell('Account backups are on', `The first backup is saved as ${key}. You only hear from this again if something fails.`);
  return `saved ${key}`;
}
