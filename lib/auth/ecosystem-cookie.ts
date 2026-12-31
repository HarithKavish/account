import 'server-only';

import { eq } from 'drizzle-orm';
import { cookies } from 'next/headers';

import { pictureAddress } from '@/lib/account/connections';
import { getDb, schema } from '@/lib/db/client';

/**
 * The ecosystem's shared display cookie.
 *
 * Every surface under `*.harithkavish.com` reads this to show who is signed in,
 * so nexus and the blog stop asking someone who signed in here a moment ago.
 * It is the same value `harith-store.js` writes in the browser, written from the
 * server so a real session produces it rather than a provider round trip in the
 * page.
 *
 * It says who someone appears to be. It never says what they may do: any
 * subdomain can write it, so nothing may authorise from it. Authorisation is the
 * `__Host-` session, verified here, every time — which is precisely why these
 * are two different cookies with two different scopes.
 */
/**
 * Readable by every subdomain, which is the point and also the limit: it says who
 * appears to be here, never that they may do anything.
 */
export const ECOSYSTEM_USER_COOKIE = 'hk.user';
const COOKIE = ECOSYSTEM_USER_COOKIE;
const DOMAIN = '.harithkavish.com';
const TTL_SECONDS = 365 * 24 * 60 * 60;

export interface DisplayUser {
  name: string;
  email: string | null;
  picture: string | null;
  /**
   * How they signed in, so a surface can say so honestly. A Google mark beside
   * the picture of someone who typed a password would simply be wrong.
   */
  provider: 'password' | 'google';
}

function shareable(host: string): boolean {
  return host === 'harithkavish.com' || host.endsWith(DOMAIN);
}

export async function publishDisplayUser(user: DisplayUser, host: string): Promise<void> {
  if (!shareable(host)) return;
  const jar = await cookies();
  // Not encoded here. Next's cookie API encodes the value on the way out, and
  // the shared store decodes once on the way in — encoding here too produced
  // %257B, which survives one decode and then fails to parse.
  jar.set(COOKIE, JSON.stringify(user), {
    domain: DOMAIN,
    path: '/',
    sameSite: 'lax',
    secure: true,
    // Readable by the shared store in the browser. It carries no authority, so
    // httpOnly would only stop the surfaces that need it from doing their job.
    httpOnly: false,
    maxAge: TTL_SECONDS,
  });
}

/**
 * Bring this browser's copy up to date with the account itself.
 *
 * For the moments that are not a fresh sign-in: something was changed here, or
 * an existing session is vouching for the person to another surface. A change
 * made on one device reaches the others only through these.
 */
export async function refreshDisplayUser(userId: string, host: string): Promise<void> {
  const [user] = await getDb()
    .select({ firstName: schema.users.firstName, lastName: schema.users.lastName })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  if (!user) return;

  // What only the sign-in knew, kept if this copy is about the same account.
  let shown: Partial<DisplayUser> = {};
  try {
    const copy = JSON.parse((await cookies()).get(COOKIE)?.value ?? '{}');
    if (String(copy?.picture).includes(`/picture/${userId}?`)) shown = copy;
  } catch {
    // Any subdomain can write it, so it may hold anything. Start again.
  }

  await publishDisplayUser(
    {
      name: `${user.firstName} ${user.lastName}`.trim(),
      email: typeof shown.email === 'string' ? shown.email : null,
      picture: pictureAddress(userId),
      provider: shown.provider === 'google' ? 'google' : 'password',
    },
    host,
  );
}

export async function clearDisplayUser(host: string): Promise<void> {
  if (!shareable(host)) return;
  const jar = await cookies();
  jar.set(COOKIE, '', { domain: DOMAIN, path: '/', maxAge: 0, secure: true, sameSite: 'lax' });
}
