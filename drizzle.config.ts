import { defineConfig } from 'drizzle-kit';
import { connectionConfig } from './lib/db/connection';
import { loadDatabaseUrlForCli } from './lib/env-cli';

/**
 * Migrations run against the DIRECT (unpooled) connection. Pooled connections
 * go through PgBouncer in transaction mode, which cannot execute the
 * session-level statements DDL migrations rely on.
 *
 * Env loading and validation are shared with every other database-touching
 * entry point (see lib/env-cli.ts), so drizzle-kit and the application can
 * never resolve to different databases.
 */
const { unpooledUrl, target, files } = loadDatabaseUrlForCli();

console.log(`[drizzle] env files: ${files.length ? files.join(', ') : '(none — using process.env)'}`);
console.log(`[drizzle] target:    ${target}`);

const { connectionString, ssl } = connectionConfig(unpooledUrl);
const address = new URL(connectionString!);

export default defineConfig({
  dialect: 'postgresql',
  schema: './lib/db/schema.ts',
  out: './drizzle',
  dbCredentials: {
    host: address.hostname,
    port: Number(address.port || 5432),
    user: decodeURIComponent(address.username),
    password: decodeURIComponent(address.password),
    database: address.pathname.slice(1),
    ssl,
  },
  strict: true,
  verbose: true,
});
