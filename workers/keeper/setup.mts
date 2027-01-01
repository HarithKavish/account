/**
 * Puts the keeper in place. Run by the owner, in this order; every step can be run again.
 * It needs wrangler and the Supabase CLI, both signed in.
 *
 *   npx tsx workers/keeper/setup.mts key             prints a new key that opens backups
 *   npx tsx workers/keeper/setup.mts role            makes the database role
 *   npx tsx workers/keeper/setup.mts connect         gives Cloudflare the address of the database
 *   npx tsx workers/keeper/setup.mts deploy [cron]   puts up the Worker
 *   npx tsx workers/keeper/setup.mts fetch <file>    waits for today's backup and saves it
 *
 * From the environment: APP_DB_PASSWORD (role), BACKUP_DB_PASSWORD (role, connect) and
 * BACKUP_KEY (deploy). Passwords may only have letters and digits.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { generateX25519Identity, identityToRecipient } from 'age-encryption';
import { Client } from 'pg';
import { connectionConfig, SUPABASE_CA } from '../../lib/db/connection';
import { createRole, grantReading, ROLE, scramVerifier } from './role';

const PROJECT = 'graxrwpkqcbhpvjlrkln';
const HOST = 'aws-2-us-east-1.pooler.supabase.com';
const ACCOUNT = 'e336e9fbd3e20dbb26269765f036e9b8';
const CONNECTION = 'account-backup';
const STORE = 'account-backups';
const AUTHORITY = 'supabase-root-2021';
const here = import.meta.dirname;

function need(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name}.`);
  return value;
}

/**
 * No shell, so nothing in an argument can be taken for a command. On Windows `wrangler` is a .cmd
 * file, which needs one, so its script is started directly.
 */
const wranglerScript = (process.env.PATH ?? '')
  .split(path.delimiter)
  .map((folder) => path.join(folder, 'node_modules', 'wrangler', 'bin', 'wrangler.js'))
  .find((file) => existsSync(file));

function run(tool: 'wrangler' | 'supabase', args: string[]): Buffer {
  const script = tool === 'wrangler' && wranglerScript;
  const done = spawnSync(script ? process.execPath : tool, script ? [script, ...args] : args, {
    env: {
      ...process.env,
      CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
      WRANGLER_HIDE_BANNER: 'true',
      NO_COLOR: '1',
      // Not for the tools to see.
      BACKUP_KEY: undefined,
      BACKUP_DB_PASSWORD: undefined,
      APP_DB_PASSWORD: undefined,
    },
  });
  if (done.error) throw new Error(`${tool} did not start: ${done.error.message}`);
  if (done.status !== 0) throw new Error(`${tool} ${args[0]} ${args[1]} failed:\n${done.stdout}\n${done.stderr}`);
  return done.stdout;
}
const wrangler = (...args: string[]) => run('wrangler', args).toString('utf8');

async function withFolder<T>(work: (folder: string) => T | Promise<T>): Promise<T> {
  const folder = mkdtempSync(path.join(tmpdir(), 'keeper-'));
  try {
    return await work(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function connectionId(): string | undefined {
  const line = wrangler('hyperdrive', 'list').split('\n').find((row) => row.split('│').some((cell) => cell.trim() === CONNECTION));
  return line?.match(/\b[0-9a-f]{32}\b/)?.[0];
}
function storeId(): string | undefined {
  const all = JSON.parse(wrangler('kv', 'namespace', 'list')) as { id: string; title: string }[];
  return all.find((one) => one.title === STORE)?.id;
}
const authorityId = () =>
  wrangler('cert', 'list').match(new RegExp(`ID: ([0-9a-f-]{36})\\s+Name: ${AUTHORITY}\\s`))?.[1];

async function as(user: string, password: string, work: (client: Client) => Promise<unknown>): Promise<void> {
  const client = new Client(connectionConfig(`postgresql://${user}.${PROJECT}:${password}@${HOST}:5432/postgres`));
  await client.connect();
  try {
    await work(client);
  } finally {
    await client.end().catch(() => {});
  }
}

const steps: Record<string, (argument?: string) => Promise<void>> = {
  async key() {
    console.log(await generateX25519Identity());
  },

  async role() {
    const password = need('BACKUP_DB_PASSWORD');
    await withFolder((folder) => {
      const file = path.join(folder, 'role.sql');
      writeFileSync(file, createRole(scramVerifier(password)));
      run('supabase', ['--workdir', folder, 'db', 'query', '--linked', '--project-ref', PROJECT, '--file', file]);
    });
    await as('account_app', need('APP_DB_PASSWORD'), (app) => app.query(grantReading));
    await as(ROLE, password, async (backup) => {
      await backup.query('select 1 from public.users limit 1');
      const secret = await backup.query('select 1 from public.sessions limit 1').then(() => true, () => false);
      if (secret) throw new Error('The role can read sessions, which it must not.');
    });
    console.log('The role can read the accounts and not the sessions.');
  },

  async connect() {
    if (!authorityId()) {
      await withFolder((folder) => {
        const file = path.join(folder, 'root.pem');
        writeFileSync(file, SUPABASE_CA);
        wrangler('cert', 'upload', 'certificate-authority', '--ca-cert', file, '--name', AUTHORITY);
      });
    }
    const authority = authorityId();
    if (!authority) throw new Error('Cloudflare does not list the certificate that was just uploaded.');

    const existing = connectionId();
    wrangler(
      'hyperdrive', ...(existing ? ['update', existing] : ['create', CONNECTION]),
      '--origin-host', HOST, '--origin-port', '5432', '--database', 'postgres',
      '--origin-user', `${ROLE}.${PROJECT}`, '--origin-password', need('BACKUP_DB_PASSWORD'),
      '--ca-certificate-id', authority, '--sslmode', 'verify-full',
      '--caching-disabled', '--origin-connection-limit', '5',
    );
    if (!storeId()) wrangler('kv', 'namespace', 'create', STORE);
    console.log('Cloudflare can reach the database.');
  },

  async deploy(cron) {
    const connection = connectionId();
    const store = storeId();
    if (!connection || !store) throw new Error('Run the connect step first.');
    const verified = wrangler('email', 'routing', 'addresses', 'list')
      .split('\n')
      .map((row) => row.split('│').map((cell) => cell.trim()))
      .filter((cells) => cells[2]?.includes('@') && /^\d{4}-/.test(cells[3] ?? ''));
    if (verified.length !== 1) throw new Error(`Expected one verified email address at Cloudflare, found ${verified.length}.`);
    const recipient = await identityToRecipient(need('BACKUP_KEY').trim());

    // The ids are looked up by name, so wrangler.toml never has to change.
    const config = path.join(here, 'wrangler.live.toml');
    const template = readFileSync(path.join(here, 'wrangler.toml'), 'utf8');
    try {
      writeFileSync(config, template.replace('"HYPERDRIVE_ID"', `"${connection}"`).replace('"KV_ID"', `"${store}"`));
      await withFolder((folder) => {
        const secrets = path.join(folder, 'secrets.json');
        writeFileSync(secrets, JSON.stringify({ BACKUP_RECIPIENT: recipient, ALERT_TO: verified[0][2] }));
        wrangler('deploy', '-c', config, '--secrets-file', secrets, ...(cron ? ['--triggers', cron] : []));
      });
    } finally {
      rmSync(config, { force: true });
    }
    console.log(cron ? `The Worker is up, on "${cron}" for now.` : 'The Worker is up, on its normal schedule.');
  },

  async fetch(file) {
    const store = storeId();
    if (!file || !store) throw new Error('Name a file, and run the connect step first.');
    const today = `accounts/${new Date().toISOString().slice(0, 10)}`;
    // Cloudflare can take a quarter of an hour to start a new schedule.
    for (const end = Date.now() + 25 * 60_000; Date.now() < end; ) {
      const keys = JSON.parse(wrangler('kv', 'key', 'list', '--namespace-id', store, '--remote', '--prefix', 'accounts/')) as { name: string }[];
      const newest = keys.map((key) => key.name).filter((name) => name >= today).sort().at(-1);
      if (newest) {
        writeFileSync(file, run('wrangler', ['kv', 'key', 'get', newest, '--namespace-id', store, '--remote']));
        console.log(`Saved ${newest}.`);
        return;
      }
      console.log('Waiting for the first run ...');
      await new Promise((resolve) => setTimeout(resolve, 30_000));
    }
    throw new Error('No backup was made within 25 minutes.');
  },
};

const [name, argument] = process.argv.slice(2);
try {
  if (!steps[name]) throw new Error(`Steps: ${Object.keys(steps).join(', ')}`);
  await steps[name](argument);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
