import { Client } from 'pg';
import { tick, type Store } from './tick';

interface Env {
  DB: { connectionString: string };
  BACKUPS: Store;
  KEEPER: { idFromName(name: string): unknown; get(id: unknown): { fetch(url: string): Promise<Response> } };
  EMAIL: { send(email: { from: string; to: string; subject: string; text: string }): Promise<unknown> };
  BACKUP_RECIPIENT: string;
  ALERT_TO: string;
}

const tell = (env: Env, subject: string, text: string) =>
  env.EMAIL.send({ from: 'account-keeper@harithkavish.com', to: env.ALERT_TO, subject, text });

/**
 * The work is done here and not in `scheduled`, because on the free plan a timed run gets 10 ms of
 * processor time, which encrypting can exceed, and a Durable Object gets 30 seconds. It stores nothing.
 */
export class Keeper {
  constructor(_state: unknown, private env: Env) {}

  async fetch(): Promise<Response> {
    const { env } = this;
    const client = new Client({ connectionString: env.DB.connectionString });
    try {
      await client.connect();
      const done = await tick(
        {
          query: (sql) => client.query(sql),
          store: env.BACKUPS,
          recipient: env.BACKUP_RECIPIENT,
          tell: (subject, text) => tell(env, subject, text),
        },
        new Date(),
      );
      return new Response(done);
    } finally {
      await client.end().catch(() => {});
    }
  }
}

const keeper = {
  async scheduled(_event: unknown, env: Env): Promise<void> {
    try {
      const done = await env.KEEPER.get(env.KEEPER.idFromName('keeper')).fetch('https://keeper/');
      console.log(await done.text());
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      await tell(
        env,
        'Account backup failed',
        `${reason}\n\nIt tries again within four hours. Backups made before today are still there.`,
      ).catch((e) => console.error('The warning could not be sent.', e));
      throw error;
    }
  },
};

export default keeper;
