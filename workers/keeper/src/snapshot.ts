/**
 * Takes one backup: every table as text, compressed, then locked with a public key.
 * The private key is not on Cloudflare, so nothing there can open a backup.
 *
 * The result is an ordinary age file (https://age-encryption.org) around gzip, so it can be
 * opened without this code. Inside: a line of JSON, then one `table<TAB>row` line per row.
 */
import { Encrypter } from 'age-encryption';

export type Query = (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;

/**
 * Never backed up. Bringing these back could sign in somebody who had signed out, or answer a
 * request that was withdrawn. Every other table is included, also ones added later.
 */
export const LEFT_OUT = [
  'sessions',
  'session_tickets',
  'oauth_codes',
  'oauth_tokens',
  'signup_limits',
  'invite_requests',
];

export interface Header {
  format: 1;
  takenAt: string;
  /** The newest migration, which says what the tables looked like. */
  migration: string;
  rows: Record<string, number>;
}

export async function snapshot(query: Query, now: Date): Promise<{ header: Header; text: string }> {
  // One moment for all tables, however long reading takes.
  await query('begin isolation level repeatable read read only');
  try {
    await query("set local timezone = 'UTC'");
    // Not information_schema, which silently hides a table this role may not read.
    const tables = await query(
      "select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'p') order by 1",
    );
    const names = tables.rows.map((row) => String(row.name)).filter((name) => !LEFT_OUT.includes(name));
    const latest = await query('select max(created_at)::text as at from drizzle.__drizzle_migrations');

    const rows: Record<string, number> = {};
    const lines: string[] = [];
    for (const name of names) {
      if (!/^[a-z_]+$/.test(name)) throw new Error(`Unexpected table name: ${name}`);
      // As text made by the database, so no JavaScript type can round a value.
      const read = await query(
        `select count(*)::int as n, string_agg('${name}' || chr(9) || to_jsonb(t)::text, chr(10)) as lines from public."${name}" t`,
      );
      rows[name] = Number(read.rows[0].n);
      if (rows[name]) lines.push(String(read.rows[0].lines));
    }
    if (!rows.users) throw new Error('The database has no accounts in it, so this was not kept as a backup.');

    const header: Header = { format: 1, takenAt: now.toISOString(), migration: String(latest.rows[0].at), rows };
    return { header, text: [JSON.stringify(header), ...lines].join('\n') };
  } finally {
    await query('rollback');
  }
}

export async function seal(text: string, recipient: string): Promise<Uint8Array> {
  const zipped = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  const encrypter = new Encrypter();
  encrypter.addRecipient(recipient);
  return encrypter.encrypt(new Uint8Array(await new Response(zipped).arrayBuffer()));
}
