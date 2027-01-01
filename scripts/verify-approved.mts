/**
 * Verifies that only an approved address can create an account, and that people
 * who already have one are not asked.
 *
 *   npm run verify:approved
 *
 * Runs the real code against a LOCAL database with the migrations applied, and
 * refuses any other: it creates accounts and commits them.
 *
 * No email is sent. Resend is replaced by a stand-in that keeps what it was given,
 * which is also where the links come from.
 */

import { createHash, randomUUID } from 'node:crypto';
import { eq, inArray, sql } from 'drizzle-orm';

import { approveEmail, isApproved, listApproved, removeApproval } from '../lib/account/approved';
import { resolveFederatedIdentity, verifyAccountPassword } from '../lib/account/identity';
import { completeAccount, confirmAccount, confirmDeletion, decide, invitedAddress, listRequests, requestInvite } from '../lib/account/invites';
import { deleteAccount } from '../lib/account/manage';
import { countAttempt } from '../lib/account/rate-limit';
import { safeNext, startedAt } from '../lib/auth/flow';
import { hashPassword } from '../lib/account/password';
import { getDb, schema } from '../lib/db/client';

if (!['127.0.0.1', 'localhost'].includes(new URL(process.env.DATABASE_URL ?? '').hostname)) {
  throw new Error('verify-approved creates accounts. Point DATABASE_URL at a local database.');
}

let failed = 0;
function check(name: string, ok: boolean) {
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
}

const db = getDb();
const accounts = () => db.$count(schema.users);
const address = () => `${randomUUID()}@example.com`;
const google = (email: string | null, emailVerified = true) => ({
  issuer: 'https://accounts.google.com',
  subject: randomUUID(),
  email,
  emailVerified,
  name: 'Test Person',
  picture: null,
});
const refused = (result: Awaited<ReturnType<typeof resolveFederatedIdentity>>) =>
  !result.ok && result.error.code === 'not_approved';

// Google
const start = await accounts();
const friend = address();
check('Google: an unapproved address is refused', refused(await resolveFederatedIdentity(google(friend))));
await approveEmail(`  ${friend.toUpperCase()} `);
await approveEmail(friend);
check('Google: approved but unproved is refused', refused(await resolveFederatedIdentity(google(friend, false))));
check('Google: no address is refused', refused(await resolveFederatedIdentity(google(null))));
check('a refusal leaves no account behind', (await accounts()) === start);

const arrival = google(friend.toUpperCase());
const joined = await resolveFederatedIdentity(arrival);
check('Google: an approved address gets an account', joined.ok && joined.data.created);
check(
  'the owner sees who joined, once',
  (await listApproved()).filter((p) => p.email === friend && p.accounts.length === 1 && p.accounts[0].proved)
    .length === 1,
);

await removeApproval(friend);
const again = await resolveFederatedIdentity(arrival);
check('signing in still works after the approval is removed', again.ok && !again.data.created);
const linked = await resolveFederatedIdentity({ ...google(friend), issuer: 'https://other.example' });
check('and so does arriving through another provider', linked.ok && !linked.data.created);
check('neither made a second account', (await accounts()) === start + 1);

// Asking for an invite
interface Sent { to: string[]; subject: string; text: string; html: string; headers: Record<string, string> }
const outbox: Sent[] = [];
let mailStatus = 200;
process.env.RESEND_API_KEY = 'test';
globalThis.fetch = async (url, init) => {
  if (String(url) !== 'https://api.resend.com/emails') throw new Error(`Unexpected request to ${url}`);
  if (mailStatus === 200) outbox.push(JSON.parse(String(init?.body)));
  return new Response('{}', { status: mailStatus });
};
const mailTo = (email: string) => outbox.filter((mail) => mail.to[0] === email);
const tokenIn = (mail: Sent) => /complete_account\?token=([\w-]+)/.exec(mail.text)?.[1] ?? '';
const waiting = async (email: string) => (await listRequests()).find((request) => request.email === email);
const password = 'a long enough password';
const complete = (token: string) => completeAccount({ token, password, confirmPassword: password });
const { inviteRequests } = schema;

/** Asks, and runs whatever is left for after the reply. */
async function ask(email: string, returnTo = '/account', message = 'Hello') {
  const result = await requestInvite({ email, message, returnTo });
  if (result.ok) await result.data.later?.();
  return result.ok;
}

const wanted = address();
check('a bad address is refused', !(await ask('not an address')));
check('a request is taken', await ask(` ${wanted.toUpperCase()} `, '/open_store', 'First'));
await ask(wanted, '/account', 'Second');
const request = await waiting(wanted);
check('asked twice, listed once, with the first message', request?.message === 'First' && request.decision === null);
check('a new address is not said to have an account', request?.hasAccount === false);
check('nothing is sent before a decision', mailTo(wanted).length === 0);

mailStatus = 500;
const failing = await decide(request!.id, 'accept');
check('a failed email is reported', failing.outcome === 'not_sent' && failing.emailError === 'unreachable');
check('and stays on the list', (await waiting(wanted))?.decision === 'accept');
check('a yes cannot become a no', (await decide(request!.id, 'reject')).outcome === 'gone');
mailStatus = 200;
const taps = await Promise.all(Array.from({ length: 5 }, () => decide(request!.id, 'accept')));
check('five taps at once send one email', taps.filter((t) => t.outcome === 'sent').length === 1 && mailTo(wanted).length === 1);
check('an answered request leaves the list', !(await waiting(wanted)));
check('accepting approves the address', await isApproved(wanted));

const token = tokenIn(mailTo(wanted)[0]);
check('the link knows its address, and looking does not spend it', (await invitedAddress(token)) === wanted && (await invitedAddress(token)) === wanted);
check('a made-up link is no use', (await invitedAddress(`${token.slice(1)}x`)) === null);
check('a short password is refused', !(await completeAccount({ token, password: 'short', confirmPassword: 'short' })).ok);
check('and so are two different ones', !(await completeAccount({ token, password, confirmPassword: `${password}.` })).ok);
await ask(wanted);
check('asking again at once sends nothing more', mailTo(wanted).length === 1);

const before = await accounts();
const made = await Promise.all(Array.from({ length: 4 }, () => complete(token)));
check('used four times at once, a link makes one account', made.filter((m) => m.ok).length === 1 && (await accounts()) === before + 1);
check('and remembers where they started', made.some((m) => m.ok && m.data.returnTo === '/open_store'));
check('a used link is no use', (await invitedAddress(token)) === null);
const signedIn = await verifyAccountPassword(wanted.toUpperCase(), password);
check('the email signs in', signedIn?.email === wanted && signedIn.emailVerified);
check('a wrong password does not', (await verifyAccountPassword(wanted, `${password}.`)) === null);
await ask(wanted);
check('somebody with an account is sent no link', mailTo(wanted).length === 1);

const newcomer = made.find((m) => m.ok);
if (newcomer?.ok) await confirmAccount(newcomer.data);
const welcome = mailTo(wanted)[1];
check('a new account is confirmed by email', welcome?.text === 'Account created successfully.\n\nWelcome to Nexus!\n\nThanks,\nHarith');

// Somebody else's user ID can look like an address. The password decides.
await db.insert(schema.users).values({
  firstName: 'Other',
  lastName: 'Person',
  userId: wanted,
  passwordHash: await hashPassword('another long password'),
});
check('an address that is also a user ID opens the right account', (await verifyAccountPassword(wanted, password))?.id === signedIn?.id);
check('for both', (await verifyAccountPassword(wanted, 'another long password'))?.userId === wanted);
const typed = address();
await db.insert(schema.users).values({ firstName: 'T', lastName: 'P', email: typed, passwordHash: await hashPassword('typed not proved') });
check('an unproved address does not sign in', (await verifyAccountPassword(typed, 'typed not proved')) === null);

await ask(typed);
check('one that has is', (await waiting(typed))?.hasAccount === true);

const unwanted = address();
await ask(unwanted);
check('a rejection is sent', (await decide((await waiting(unwanted))!.id, 'reject')).outcome === 'sent' && mailTo(unwanted)[0].text.includes('after a few weeks'));
check('approves nobody', !(await isApproved(unwanted)));
check('and keeps nothing', (await db.$count(inviteRequests, eq(inviteRequests.email, unwanted))) === 0);
await ask(unwanted);
check('so they can ask again', Boolean(await waiting(unwanted)));

const known = address();
await approveEmail(known);
await ask(known);
check('an address approved beforehand gets its link without a decision', mailTo(known).length === 1 && !(await waiting(known)));
await db.update(inviteRequests).set({ decidedAt: sql`now() - interval '61 minutes'` }).where(eq(inviteRequests.email, known));
await ask(known);
const [older, newer] = mailTo(known).map(tokenIn);
const refs = mailTo(known).map((mail) => mail.headers['X-Entity-Ref-ID']);
check('Gmail is told the two are separate', Boolean(refs[0]) && refs[0] !== refs[1]);
check('a lost link is replaced', (await invitedAddress(older)) === null && (await invitedAddress(newer)) === known);
await removeApproval(known);
await db.insert(inviteRequests).values({ email: known, message: '', returnTo: '/', status: 'accepted', decidedAt: sql`now()`, tokenHash: createHash('sha256').update('late').digest('hex'), tokenExpiresAt: sql`now() + interval '1 day'` });
check('a link that was still being sent when the approval was taken back is no use', !(await complete('late')).ok);
await db.delete(inviteRequests).where(eq(inviteRequests.email, known));
check('taking back the approval ends the invitation', (await invitedAddress(newer)) === null);

// Leaving, and coming back
const returning = address();
await ask(returning);
await decide((await waiting(returning))!.id, 'accept');
const first = await complete(tokenIn(mailTo(returning)[0]));
const left = first.ok ? await deleteAccount(first.data.id) : null;
check('leaving works, and says who to tell', left?.ok === true && left.data.email === returning);
if (first.ok) await confirmDeletion(first.data);
const goodbye = mailTo(returning)[1];
check('a deleted account is confirmed by email', goodbye?.text === 'Account deleted successfully.\n\nWe would always love to have you back!\n\nThanks,\nHarith');
check('and ends the approval', !(await isApproved(returning)));
await ask(returning);
check('coming back is a new request', (await waiting(returning))?.decision === null && mailTo(returning).length === 2);
await decide((await waiting(returning))!.id, 'accept');
check('which gets a link that works', (await complete(tokenIn(mailTo(returning)[2]))).ok);

const squatted = address();
await approveEmail(squatted);
const [squatter] = await db.insert(schema.users).values({ firstName: 'S', lastName: 'Q', email: squatted }).returning();
const unproved = await deleteAccount(squatter.id);
check('an unproved address is told nothing', unproved.ok && unproved.data.email === null);
check('deleting an account with an unproved address leaves the approval alone', await isApproved(squatted));
check('deleting an account that is gone says so', !(await deleteAccount(squatter.id).catch(() => ({ ok: false }))).ok);

const late = address();
await approveEmail(late);
await ask(late);
await db.update(inviteRequests).set({ tokenExpiresAt: sql`now() - interval '1 minute'` }).where(eq(inviteRequests.email, late));
check('an expired link is no use', !(await complete(tokenIn(mailTo(late)[0]))).ok);
await ask(late);

const viaGoogle = address();
await approveEmail(viaGoogle);
await ask(viaGoogle);
const googled = await resolveFederatedIdentity(google(viaGoogle));
check('joining with Google instead uses up the invitation', googled.ok && (await invitedAddress(tokenIn(mailTo(viaGoogle)[0]))) === null);

for (const odd of ['"<b>x</b>"@example.com', 'evil.example/x<victim@example.com>', 'a@example.com,b@example.com', 'a:b@example.com']) {
  check(`${odd} is refused`, !(await ask(odd)));
}
check('an ordinary odd address is not', await ask(`o'neil+${randomUUID()}@mail.example.co.uk`));

const bouncing = address();
await ask(bouncing);
mailStatus = 422;
await decide((await waiting(bouncing))!.id, 'reject');
mailStatus = 200;
check('a no that cannot be sent stays on the list', (await waiting(bouncing))?.decision === 'reject');
await db.update(inviteRequests).set({ decidedAt: sql`now() - interval '8 days'` }).where(eq(inviteRequests.email, bouncing));
check('for a week', !(await waiting(bouncing)) && (await db.$count(inviteRequests, eq(inviteRequests.email, bouncing))) === 0);

// A full list
const invited = address();
await approveEmail(invited);
const crowd = Array.from({ length: 50 }, () => ({ email: address(), message: '', returnTo: '/' }));
await db.insert(inviteRequests).values(crowd);
check('a full list refuses a stranger', !(await ask(address())));
check('and an approved address alike', !(await ask(invited)));
await db.delete(inviteRequests).where(inArray(inviteRequests.email, crowd.map((r) => r.email)));

// Too many attempts
const key = randomUUID();
const tries = await Promise.all(Array.from({ length: 8 }, () => countAttempt(key, 5)));
check('eight attempts at once: five get through', tries.filter((t) => t.allowed).length === 5);

// Where they go afterwards
const authorize = (query: string) => startedAt(`/oauth/authorize?${query}&state=x`);
check('from an app: its front page', authorize('client_id=forge') === 'https://forge.harithkavish.com/');
check('from Nexus: Nexus', authorize('client_id=nexus') === 'https://connect.harithkavish.com/');
check('from the Store: the Store', authorize('client_id=nexus&from=store') === '/open_store');
check('from an unknown app: the account', authorize('client_id=nobody') === '/account');
check('from a page: that page', startedAt('https://store.harithkavish.com/x') === 'https://store.harithkavish.com/x');
for (const next of ['/.//evil.example', '/..//evil.example', '/%2e//evil.example', '//evil.example', '/\\evil.example', '/a/..//evil.example']) {
  check(`${next} stays here`, new URL(safeNext(next), 'https://here.example').host === 'here.example');
}
check('from another site: the account', startedAt('https://example.com/') === '/account');

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
