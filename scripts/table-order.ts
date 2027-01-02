import { getTableName, is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import * as schema from '../lib/db/schema';

/** Our tables, each after the ones it refers to. */
export function tablesInOrder(leaveOut: string[]): string[] {
  const waiting = new Map<string, Set<string>>();
  for (const table of Object.values(schema)) {
    if (!is(table, PgTable)) continue;
    const name = getTableName(table);
    if (leaveOut.includes(name)) continue;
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
