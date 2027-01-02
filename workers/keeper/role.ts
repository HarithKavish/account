/**
 * The database role the keeper signs in with. It can read the tables that are backed up, and
 * nothing else: no writing, and not the tables that hold sessions and tokens.
 */
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';
import { LEFT_OUT } from './src/snapshot';

export const ROLE = 'account_backup';

/** What PostgreSQL stores for a password, so the password itself is never in a statement. */
export function scramVerifier(password: string, salt = randomBytes(16)): string {
  const salted = pbkdf2Sync(password, salt, 4096, 32, 'sha256');
  const hmac = (text: string) => createHmac('sha256', salted).update(text).digest();
  const stored = createHash('sha256').update(hmac('Client Key')).digest('base64');
  return `SCRAM-SHA-256$4096:${salt.toString('base64')}$${stored}:${hmac('Server Key').toString('base64')}`;
}

/** Run by the administrator of the database. Running it again sets the password again. */
export const createRole = (verifier: string) => `
do $$ begin
  if not exists (select from pg_roles where rolname = '${ROLE}') then create role ${ROLE}; end if;
end $$;
alter role ${ROLE} login connection limit 10 password '${verifier}';
grant usage on schema public to ${ROLE};
`;

/** Run by the app's role, which owns the tables. Tables it adds later are readable too. */
export const grantReading = `
begin;
grant usage on schema drizzle to ${ROLE};
grant select on all tables in schema public, drizzle to ${ROLE};
revoke all on ${LEFT_OUT.map((name) => `public.${name}`).join(', ')} from ${ROLE};
alter default privileges in schema public grant select on tables to ${ROLE};
commit;
`;
