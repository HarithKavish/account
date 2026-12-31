import 'server-only';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import { pictureAddress } from '@/lib/account/connections';
import { publishDisplayUser } from './ecosystem-cookie';
import { safeNext } from './flow';
import { destinationFor } from './handoff';
import { hostOf } from './hosts';
import { createSession } from './session';

/**
 * Start a session for somebody who has just used their password, and take them on.
 *
 * A destination on another of our hostnames cannot see the cookie just set —
 * `__Host-` is host-only — so the trip goes through that host's adopt route,
 * which establishes a session of its own. Anywhere else is unchanged.
 */
export async function enter(account: { id: string; name: string }, next: string | null): Promise<never> {
  const headerList = await headers();
  const host = hostOf(headerList.get('host'));

  await createSession(account.id, headerList.get('user-agent'));
  await publishDisplayUser(
    { name: account.name, email: null, picture: pictureAddress(account.id), provider: 'password' },
    host,
  );
  redirect(await destinationFor(safeNext(next), host, account.id));
}
