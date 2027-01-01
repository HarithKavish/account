/**
 * Opens a backup made by workers/keeper, and puts it into an empty database when told to.
 *
 *   BACKUP_KEY=AGE-SECRET-KEY-... npx tsx scripts/restore-backup.mts <file>            only opens it
 *   ... DATABASE_URL_UNPOOLED=... npx tsx scripts/restore-backup.mts <file> --restore
 *
 * The target must already have the tables (db:migrate) and be EMPTY. Prints table names and
 * counts, never rows.
 */
import { readFile } from 'node:fs/promises';
import { Client } from 'pg';
import { connectionConfig } from '../lib/db/connection';
import { describeTarget } from '../lib/env';
import { openBackup, restoreBackup } from './backup-file';

const [file, flag] = process.argv.slice(2);
const url = process.env.DATABASE_URL_UNPOOLED;
try {
  if (!file || !process.env.BACKUP_KEY) throw new Error('Give a backup file, and its key in BACKUP_KEY.');
  const backup = await openBackup(await readFile(file), process.env.BACKUP_KEY);
  console.log(`taken ${backup.header.takenAt}`);
  for (const [name, count] of Object.entries(backup.header.rows)) console.log(`${name.padEnd(24)}${count}`);
  console.log('\nThe backup opens and is complete.');

  if (flag === '--restore') {
    if (!url) throw new Error('Set DATABASE_URL_UNPOOLED.');
    console.log(`into  ${describeTarget(url)}`);
    const target = new Client(connectionConfig(url));
    await target.connect();
    try {
      await restoreBackup((sql, values) => target.query(sql, values), backup);
    } finally {
      await target.end().catch(() => {});
    }
    console.log('Restored. Every table matches the backup.');
  }
} catch (error) {
  console.error(`\nNothing was restored. ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
}
