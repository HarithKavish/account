/**
 * Verifies that a new account needs an invitation, and that nobody else does.
 *
 *   npm run verify:invites
 *
 * Runs the real code against a LOCAL database with the migrations applied, and
 * refuses any other: it creates accounts and commits them.
 *
 * The password path needs a request (its rate limit reads the headers), so what
 * is exercised here is Google sign-in and the invitation both paths spend.
 */

import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';

import { cancelInvite, createInvite, isInviteOpen, listInvites } from '../lib/account/invites';
import { resolveFederatedIdentity } from '../lib/account/identity';
import { getDb, schema } from '../lib/db/client';

if (!['127.0.0.1', 'localhost'].includes(new URL(process.env.DATABASE_URL ?? '').hostname)) {
  throw new Error('verify-invites creates accounts. Point DATABASE_URL at a local database.');
}

let failed = 0;
function check(name: string, ok: boolean) {
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
}

const db = getDb();
const accounts = () => db.$count(schema.users);
const person = (over: Partial<Parameters<typeof resolveFederatedIdentity>[0]> = {}) => ({
  issuer: 'https://accounts.google.com',
  subject: randomUUID(),
  email: `${randomUUID()}@example.com`,
  emailVerified: true,
  name: 'Test Person',
  picture: null,
  ...over,
});
const refused = (result: Awaited<ReturnType<typeof resolveFederatedIdentity>>) =>
  !result.ok && result.error.code === 'invitation_required';

const start = await accounts();
check('no invitation is refused', refused(await resolveFederatedIdentity(person())));
check('a made-up one is refused', refused(await resolveFederatedIdentity(person(), 'A'.repeat(43))));
check('a malformed one is refused', refused(await resolveFederatedIdentity(person(), "' or 1=1")));
check('a refusal leaves no account behind', (await accounts()) === start);

const token = await createInvite('verify');
const guest = person();
const joined = await resolveFederatedIdentity(guest, token);
check('a valid one creates the account', joined.ok && joined.data.created);
check('it is spent afterwards', !(await isInviteOpen(token)));
check('a spent one is refused', refused(await resolveFederatedIdentity(person(), token)));
check('and leaves no account behind', (await accounts()) === start + 1);
check(
  'it records who joined',
  (await listInvites()).some((invite) => invite.note === 'verify' && invite.joined === 'Test Person'),
);

const again = await resolveFederatedIdentity(guest);
check('signing in again needs none', again.ok && !again.data.created);
const linked = await resolveFederatedIdentity(person({ issuer: 'https://other.example', email: guest.email }));
check('a proved address links without one', linked.ok && !linked.data.created);
check(
  'an unproved address does not',
  refused(await resolveFederatedIdentity(person({ email: guest.email, emailVerified: false }))),
);

const unused = await createInvite('unused');
await resolveFederatedIdentity(guest, unused);
check('signing in does not spend an invitation', await isInviteOpen(unused));

const race = await createInvite('race');
const before = await accounts();
const results = await Promise.all(
  Array.from({ length: 5 }, () => resolveFederatedIdentity(person(), race)),
);
check('five at once on one link: one gets in', results.filter((result) => result.ok).length === 1);
check('the others are told why', results.filter(refused).length === 4);
check('and one account exists for it', (await accounts()) === before + 1);

if (joined.ok) await db.delete(schema.users).where(eq(schema.users.id, joined.data.profile.id));
check('deleting the account removes its invitation', !(await listInvites()).some((i) => i.note === 'verify'));
check('and its link still does not work', refused(await resolveFederatedIdentity(person(), token)));

const late = await createInvite('late');
await db
  .update(schema.invites)
  .set({ expiresAt: new Date(Date.now() - 1000) })
  .where(eq(schema.invites.note, 'late'));
check('an expired one is refused', refused(await resolveFederatedIdentity(person(), late)));

const withdrawn = await createInvite('withdrawn');
const open = (await listInvites()).find((invite) => invite.note === 'withdrawn');
await cancelInvite(open!.id);
check('a cancelled one is refused', refused(await resolveFederatedIdentity(person(), withdrawn)));

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
