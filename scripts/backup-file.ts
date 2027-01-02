import { gunzipSync } from 'node:zlib';
import { Decrypter } from 'age-encryption';
import { LEFT_OUT, type Header } from '../workers/keeper/src/snapshot';
import { tablesInOrder } from './table-order';

export interface Backup {
  header: Header;
  /** Rows as the database wrote them, by table. */
  tables: Map<string, string[]>;
}

type Query = (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

export async function openBackup(file: Uint8Array, key: string): Promise<Backup> {
  const decrypter = new Decrypter();
  decrypter.addIdentity(key.trim());
  const text = gunzipSync(await decrypter.decrypt(file)).toString('utf8');
  const [first, ...lines] = text.split('\n');
  const header = JSON.parse(first) as Header;
  if (header.format !== 1) throw new Error(`This version cannot read backup format ${header.format}.`);

  const tables = new Map<string, string[]>(Object.keys(header.rows).map((name) => [name, []]));
  for (const line of lines) {
    const tab = line.indexOf('\t');
    const rows = tables.get(line.slice(0, tab));
    if (!rows) throw new Error('The backup has a row of a table it does not list.');
    rows.push(line.slice(tab + 1));
  }
  for (const [name, rows] of tables) {
    if (rows.length !== header.rows[name]) {
      throw new Error(`The backup lists ${header.rows[name]} rows of "${name}" but has ${rows.length}.`);
    }
  }
  return { header, tables };
}

/** Everything in one transaction, into empty tables, and only if it reads back identical. */
export async function restoreBackup(query: Query, { header, tables }: Backup): Promise<void> {
  const order = tablesInOrder(LEFT_OUT);
  const unknown = [...tables.keys()].filter((name) => !order.includes(name));
  if (unknown.length) throw new Error(`The backup has tables this version does not know: ${unknown.join(', ')}`);

  await query('begin');
  try {
    await query("set local timezone = 'UTC'");
    const { rows: [{ at }] } = await query('select max(created_at)::text as at from drizzle.__drizzle_migrations');
    if (at !== header.migration) {
      throw new Error(
        `The newest migration of the target is ${at}, and of the backup ${header.migration}. Migrate an empty ` +
          `database with the version of this repository whose drizzle/meta/_journal.json ends with ${header.migration}.`,
      );
    }
    for (const name of order) {
      if ((await query(`select 1 from "${name}" limit 1`)).rows.length) throw new Error(`"${name}" is not empty in the target.`);
    }
    for (const name of order) {
      const rows = tables.get(name) ?? [];
      for (let i = 0; i < rows.length; i += 500) {
        await query(`insert into "${name}" select * from jsonb_populate_recordset(null::"${name}", $1::jsonb)`, [
          `[${rows.slice(i, i + 500).join(',')}]`,
        ]);
      }
      const back = await query(`select to_jsonb(t)::text as row from "${name}" t`);
      if (back.rows.map((r) => r.row).sort().join('\n') !== [...rows].sort().join('\n')) {
        throw new Error(`"${name}" does not read back the same.`);
      }
    }
    await query('commit');
  } catch (error) {
    await query('rollback').catch(() => {});
    throw error;
  }
}
