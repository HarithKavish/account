import { after, NextResponse } from 'next/server';

import { resolveFederatedIdentity, issueRecoveryCodes } from '@/lib/account/identity';
import { confirmAccount } from '@/lib/account/invites';
import { linkIdentity, pictureAddress } from '@/lib/account/connections';
import { completeFlow } from '@/lib/auth/google';
import { redirectUri, safeNext, takeFlowCookie } from '@/lib/auth/flow';
import { destinationFor } from '@/lib/auth/handoff';
import { ACCOUNT_HOST } from '@/lib/auth/hosts';
import { createSession, getSessionUser } from '@/lib/auth/session';
import { stashRecoveryCodes } from '@/lib/auth/recovery-handoff';
import { publishDisplayUser } from '@/lib/auth/ecosystem-cookie';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Every failure lands here. The reason is never in the URL. */
function refuse(origin: string, error = 'sign_in_failed') {
  return NextResponse.redirect(`${origin}/login?error=${error}`);
}

/**
 * Return from Google — contract §7.6.
 *
 * The assertion is verified here, the account half is asked which HarithKavish
 * account the subject belongs to, and only then does a session exist.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = url.origin;

  const flow = await takeFlowCookie();
  // A Gravatar trip cannot be redeemed here, however it arrives.
  if (!flow || flow.provider !== 'google') return refuse(origin);

  // Google reports its own failures — a denied consent, a cancelled prompt.
  if (url.searchParams.get('error')) return refuse(origin);

  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');

  // The state must be the one this browser started with, or the callback is
  // someone else's — which is the whole point of carrying it.
  if (!code || !state || state !== flow.state) return refuse(origin);

  const identity = await completeFlow(code, flow, redirectUri());
  if (!identity) return refuse(origin);

  /*
   * Connecting a provider to the account already signed in.
   *
   * Deliberately never reaches `resolveFederatedIdentity`: that function may
   * create an account, and the whole point of linking is that the account
   * already exists. No session is issued either — the one in hand is the one
   * that asked.
   */
  if (flow.mode === 'link') {
    const session = await getSessionUser();
    if (!session) return refuse(origin);

    const linked = await linkIdentity(session.userId, identity);

    /*
     * Back to where the account is managed, which is the account host — this
     * flow runs on the front door, and landing someone on a management page
     * there would be the same pages at the wrong address. The handoff gives
     * that host a session if it does not already hold one.
     */
    const back = new URL(safeNext(flow.next), `https://${ACCOUNT_HOST}`);
    if (linked.ok) back.searchParams.set('connected', 'google');
    // Two very different problems: one the person can act on, one they cannot.
    // Telling them apart is the difference between a next step and a dead end.
    else back.searchParams.set('error', linked.error.code === 'identity_taken' ? 'link_taken' : 'link_failed');

    return NextResponse.redirect(
      await destinationFor(back.toString(), url.hostname, session.userId),
    );
  }

  const resolved = await resolveFederatedIdentity(identity);
  if (!resolved.ok) {
    return refuse(origin, resolved.error.code === 'not_approved' ? 'not_approved' : undefined);
  }

  const { profile, created } = resolved.data;
  await createSession(profile.id, request.headers.get('user-agent'));

  // Tell the rest of the ecosystem who is here, so nexus and the blog stop
  // asking someone who just signed in. Display only — see ecosystem-cookie.ts.
  await publishDisplayUser(
    {
      name: `${profile.firstName} ${profile.lastName}`.trim(),
      email: identity.emailVerified ? identity.email : null,
      picture: pictureAddress(profile.id),
      provider: 'google',
    },
    url.hostname,
  );

  // A federated-only account has exactly one way in, and the ecosystem does not
  // control it. Codes are issued at creation and shown once, before the person
  // goes anywhere else — waiting for them to ask is how lockout happens.
  if (created) {
    const { id, email } = profile;
    if (email) after(() => confirmAccount({ id, email }));
    const codes = await issueRecoveryCodes(profile.id);
    if (codes.ok) {
      await stashRecoveryCodes(codes.data);
      return NextResponse.redirect(`${origin}/recovery-codes`);
    }
  }

  /*
   * `safeNext` returns an absolute URL for another ecosystem host and a path for
   * this one, so it is resolved against the origin rather than concatenated with
   * it — `origin + "https://nexus…"` is not a URL.
   *
   * As with password sign-in, a destination on one of our own hostnames goes via
   * its adopt route so it arrives holding a session.
   */
  const destination = new URL(safeNext(flow.next), origin).toString();
  return NextResponse.redirect(await destinationFor(destination, url.hostname, profile.id));
}
