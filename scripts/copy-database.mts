/**
 * Copies every account from one PostgreSQL database to another, for changing provider.
 *
 *   SOURCE_DATABASE_URL=... DATABASE_URL_UNPOOLED=... npx tsx scripts/copy-database.mts
 *
 * Only reads the source. The target must already have the tables (db:migrate) and be EMPTY.
 * Everything lands in one transaction, and only if each table reads back identical to the
 * source; otherwise nothing is kept. Prints table names and counts, never rows.
 */
import { createHash } from 'node:crypto';
import { getTableName, is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { Client } from 'pg';
import { connectionConfig } from '../lib/db/connection';
import { describeTarget } from '../lib/env';
import * as schema from '../lib/db/schema';

const from = process.env.SOURCE_DATABASE_URL;
const to = process.env.DATABASE_URL_UNPOOLED;
if (!from || !to) throw new Error('Set SOURCE_DATABASE_URL and DATABASE_URL_UNPOOLED.');

/**
 * Sign-up counters live ten minutes, so they are left behind. The approved
 * addresses and invite requests are the target's own: the first database this
 * copies from has neither.
 */
const NOT_COPIED: string[] = [schema.signupLimits, schema.approvedEmails, schema.inviteRequests].map((table) =>
  getTableName(table),
);

/** Our tables, each after the ones it refers to. */
function tablesInOrder(): string[] {
  const waiting = new Map<string, Set<string>>();
  for (const table of Object.values(schema)) {
    if (!is(table, PgTable)) continue;
    const name = getTableName(table);
    if (NOT_COPIED.includes(name)) continue;
    const needs = getTableConfig(table).foreignKeys.map((key) => getTableName(key.reference().foreignTable));
    waiting.set(name, new Set(needs.filter((other) => other !== name)));
  }
  const order: string[] = [];
  while (waiting.size) {
    const ready = [...waiting].filter(([, needs]) => [...needs].every((n) => order.includes(n))).map(([n]) => n);
    if (!ready.length) throw new Error('The tables refer to each other in a circle.');
    for (const name of ready) { order.push(name); waiting.delete(name); }
  }
  return order;
}

async function read(client: Client, table: string) {
  // As text, so no JavaScript type can round a value. Both sides write dates in UTC.
  const { rows } = await client.query<{ row: string }>(`select to_jsonb(t)::text as row from "${table}" t`);
  const lines = rows.map((r) => r.row).sort();
  return { lines, hash: createHash('sha256').update(lines.join('\n')).digest('hex') };
}

const source = new Client(connectionConfig(from));
const target = new Client(connectionConfig(to));
console.log(`from  ${describeTarget(from)}\nto    ${describeTarget(to)}\n`);
if (describeTarget(from) === describeTarget(to) && !process.env.COPY_TEST) throw new Error('Those are the same database.');

try {
  await source.connect();
  await target.connect();
  await source.query('begin isolation level repeatable read read only');
  await target.query('begin');
  for (const client of [source, target]) await client.query("set local timezone = 'UTC'");
  if (process.env.COPY_TEST) await source.query(`set local search_path = ${process.env.COPY_TEST}`);

  const tables = tablesInOrder();
  const known = await source.query<{ name: string }>(
    "select table_name as name from information_schema.tables where table_schema = current_schema() and table_type = 'BASE TABLE'",
  );
  const extra = known.rows.map((r) => r.name).filter((name) => ![...tables, ...NOT_COPIED].includes(name));
  if (extra.length) throw new Error(`The source has tables this version does not know: ${extra.join(', ')}`);

  for (const table of tables) {
    if ((await target.query(`select 1 from "${table}" limit 1`)).rowCount) throw new Error(`"${table}" is not empty in the target.`);
    const before = await read(source, table);
    for (let i = 0; i < before.lines.length; i += 500) {
      await target.query(`insert into "${table}" select * from jsonb_populate_recordset(null::"${table}", $1::jsonb)`, [
        `[${before.lines.slice(i, i + 500).join(',')}]`,
      ]);
    }
    const after = await read(target, table);
    if (after.hash !== before.hash) throw new Error(`"${table}" does not read back the same.`);
    console.log(`${table.padEnd(24)}${after.lines.length}`);
  }
  await target.query(process.env.COPY_TEST ? 'rollback' : 'commit');
  console.log('\nEvery table matches the source.');
} catch (error) {
  await target.query('rollback').catch(() => {});
  console.error(`\nNothing was copied. ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
} finally {
  await source.end().catch(() => {});
  await target.end().catch(() => {});
}
