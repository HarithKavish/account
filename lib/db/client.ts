import 'server-only';

import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { readDatabaseEnv } from '../env';
import { connectionConfig } from './connection';
import * as schema from './schema';

/**
 * Database access for the Account Platform.
 *
 * `server-only` above makes it a build error to import this from a client
 * component, so the connection string and the query layer cannot leak into a
 * browser bundle.
 *
 * A pool rather than one connection per query, because account creation writes
 * the user and its audit event in one transaction.
 */

function connectionString(): string {
  // Same validation the CLI tooling uses, so the app and migrations agree on
  // what a valid configuration is — including that the pooled and direct URLs
  // must address the same database. Throws loudly rather than falling back; a
  // silent default would mean an account "created" against nothing.
  return readDatabaseEnv().url;
}

// Reused across hot reloads in development so a long dev session does not
// exhaust the connection limit.
const globalForDb = globalThis as unknown as { __accountDbPool?: Pool };

function getPool(): Pool {
  if (!globalForDb.__accountDbPool) {
    const pool = new Pool({ ...connectionConfig(connectionString()), max: 5, idleTimeoutMillis: 5_000 });
    // An idle connection the server closes is reported here, and without a
    // listener Node ends the process. The pool replaces it by itself.
    pool.on('error', (error) => console.error('[db] idle connection lost:', error.message));
    globalForDb.__accountDbPool = pool;
  }
  return globalForDb.__accountDbPool;
}

export function getDb() {
  return drizzle(getPool(), { schema });
}

export { schema };
