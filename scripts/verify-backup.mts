/**
 * Verifies that a backup holds every account and can be restored.
 *
 *   npm run verify:backup
 *
 * Needs nothing: two databases are made in memory, with the real migrations and made-up people.
 */
import { PGlite } from '@electric-sql/pglite';
import { generateX25519Identity, identityToRecipient } from 'age-encryption';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { createRole, grantReading, ROLE, scramVerifier } from '../workers/keeper/role';
import { LEFT_OUT, snapshot, type Query } from '../workers/keeper/src/snapshot';
import { KEEP_DAYS, tick, type Store } from '../workers/keeper/src/tick';
import { openBackup, restoreBackup } from './backup-file';
import { tablesInOrder } from './table-order';

let failed = 0;
function check(name: string, ok: boolean) {
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
}
/** The reason it was refused, or '' when it was not. */
const refusal = (work: Promise<unknown>) => work.then(() => '', (error: Error) => error.message);

async function database() {
  const db = new PGlite();
  await migrate(drizzle(db), { migrationsFolder: 'drizzle' });
  return db;
}
async function contents(db: PGlite, tables: string[]) {
  const all: Record<string, unknown[]> = {};
  for (const name of tables) {
    all[name] = (await db.query(`select to_jsonb(t)::text as row from "${name}" t order by 1`)).rows;
  }
  return JSON.stringify(all);
}

const [source, target] = await Promise.all([database(), database()]);
const A = '00000000-0000-4000-8000-000000000001';
const B = '00000000-0000-4000-8000-000000000002';
await source.exec(`
  insert into users (id, user_id, password_hash, first_name, last_name, email, created_at) values
    ('${A}', 'tab', 'hash', E'Tab\\there', E'New\\nline', 'a@example.com', '2026-08-29T16:48:53.448123Z'),
    ('${B}', null, null, '"Quote" \\ தமிழ் 😀', '', null, now());
  insert into user_identities (user_id, issuer, subject) values ('${A}', 'https://accounts.google.com', 'x');
  insert into recovery_codes (user_id, code_hash) select '${A}', 'code' || n from generate_series(1, 1200) n;
  insert into webauthn_credentials (user_id, credential_id, public_key, counter, backed_up, display_name)
    values ('${A}', 'credential', 'key', 2147483647, true, 'PC');
  insert into account_events (user_id, type, metadata) values
    ('${A}', 'account_created', '{"a": 1.50, "big": 12345678901234567890}'), (null, 'account_deleted', null);
  insert into approved_emails (email) values ('b@example.com');
  insert into sessions (user_id, token_hash, expires_at) values ('${A}', 'SECRET-SESSION', now() + interval '1 day');
`);

// The role, exactly as setup makes it.
await source.exec(createRole(scramVerifier('made-up')));
await source.exec(grantReading);
await source.exec(`create role check_password login password 'made-up'`);
const made = (await source.query<{ p: string }>("select rolpassword as p from pg_authid where rolname = 'check_password'")).rows[0].p;
check('the password verifier is the one PostgreSQL makes', scramVerifier('made-up', Buffer.from(made.split(/[:$]/)[2], 'base64')) === made);

await source.exec(`set role ${ROLE}`);
check('the role cannot read sessions', /permission denied/.test(await refusal(source.query('select 1 from sessions'))));
check('the role cannot write', /permission denied/.test(await refusal(source.query('delete from users'))));

const key = await generateX25519Identity();
const saved = new Map<string, { value: Uint8Array; options: { expirationTtl: number } }>();
const store: Store = {
  list: async ({ prefix }) => ({ keys: [...saved.keys()].filter((name) => name.startsWith(prefix)) }),
  put: async (name, value, options) => void saved.set(name, { value, options }),
};
const told: string[] = [];
const query: Query = (sql) => source.query<Record<string, unknown>>(sql);
const job = { query, store, recipient: await identityToRecipient(key), tell: async (subject: string) => void told.push(subject) };

const day = new Date('2027-01-02T00:17:00Z');
const started = process.cpuUsage();
check('the first run of a day saves a backup', (await tick(job, day)) === 'saved accounts/2027-01-02.age');
console.log(`     ${Math.round(process.cpuUsage(started).user / 1000)} ms of processor time, database included`);
check('the next run does not', (await tick(job, new Date('2027-01-02T04:17:00Z'))) === 'awake' && saved.size === 1);
check('the next day does', (await tick(job, new Date('2027-01-03T00:17:00Z'))).startsWith('saved') && saved.size === 2);
check('only the first backup ever is announced', told.length === 1);

const { value, options } = saved.get('accounts/2027-01-02.age')!;
check(`it goes after ${KEEP_DAYS} days`, options.expirationTtl === KEEP_DAYS * 86400);
check('it cannot be read without the key', !Buffer.from(value).includes('a@example.com'));
check('another key does not open it', (await refusal(openBackup(value, await generateX25519Identity()))) !== '');
const damaged = value.slice();
damaged[damaged.length - 20] ^= 1;
check('a damaged file is refused', (await refusal(openBackup(damaged, key))) !== '');

const backup = await openBackup(value, key);
const expected = tablesInOrder(LEFT_OUT);
check('every table is in it, except those left out', [...backup.tables.keys()].sort().join() === [...expected].sort().join());
check('no session is in it', ![...backup.tables.values()].flat().join().includes('SECRET-SESSION'));

const put = (sql: string, values?: unknown[]) => target.query<Record<string, unknown>>(sql, values);
const older = { ...backup, header: { ...backup.header, migration: '1' } };
check('another version of the tables is refused', /newest migration/.test(await refusal(restoreBackup(put, older))));
await restoreBackup(put, backup);
await source.exec('reset role');
check('restored, every table is identical', (await contents(source, expected)) === (await contents(target, expected)));
const before = await contents(target, expected);
check('a database with accounts is refused', /not empty/.test(await refusal(restoreBackup(put, backup))) && before === (await contents(target, expected)));

await source.exec(`create table later (secret text); set role ${ROLE}`);
check('a table added later is included', 'later' in (await snapshot(query, day)).header.rows);
await source.exec(`reset role; revoke select on later from ${ROLE}; set role ${ROLE}`);
check('a table it may not read is an error, not a gap', /permission denied/.test(await refusal(snapshot(query, day))));
await source.exec(`reset role; drop table later; delete from users; set role ${ROLE}`);
check('an empty database is not kept as a backup', /no accounts/.test(await refusal(tick(job, new Date('2027-01-04T00:17:00Z')))) && saved.size === 2);

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
