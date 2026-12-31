/**
 * Verifies that only an approved address can create an account, and that people
 * who already have one are not asked.
 *
 *   npm run verify:approved
 *
 * Runs the real code against a LOCAL database with the migrations applied, and
 * refuses any other: it creates accounts and commits them.
 *
 * The sign-up form needs a request (its rate limit reads the headers), so of
 * that path only the check it depends on is exercised here.
 */

import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';

import { approveEmail, checkTypedAddress, listApproved, removeApproval } from '../lib/account/approved';
import { resolveFederatedIdentity } from '../lib/account/identity';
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

// The sign-up form
const typed = address();
check('form: an unapproved address is refused', (await checkTypedAddress(db, typed)) === 'not_approved');
check('form: an existing but unapproved one too', (await checkTypedAddress(db, friend)) === 'not_approved');
await approveEmail(friend);
check('form: an approved one that has an account is refused', (await checkTypedAddress(db, friend)) === 'has_account');
await approveEmail(typed);
check('form: an approved new one is allowed', (await checkTypedAddress(db, typed)) === 'allowed');

const attempts = await Promise.all(
  Array.from({ length: 5 }, () =>
    db.transaction(async (tx) => {
      const verdict = await checkTypedAddress(tx, typed);
      if (verdict === 'allowed') {
        await tx.insert(schema.users).values({ firstName: 'Typed', lastName: 'Person', email: typed });
      }
      return verdict;
    }),
  ),
);
check('form: five at once with one address: one gets in', attempts.filter((v) => v === 'allowed').length === 1);

const owner = await resolveFederatedIdentity(google(typed));
check(
  'the real owner of a typed address still gets their own account',
  owner.ok && owner.data.created && owner.data.profile.emailVerified,
);

const other = address();
await approveEmail(other);
if (joined.ok) {
  await db
    .update(schema.userIdentities)
    .set({ emailAtLink: other.toUpperCase() })
    .where(eq(schema.userIdentities.userId, joined.data.profile.id));
}
check('form: an address known only from a connected Google is refused', (await checkTypedAddress(db, other)) === 'has_account');

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
