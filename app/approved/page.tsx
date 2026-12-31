import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { AccountLayout } from '@/components/account-layout';
import { AppShell } from '@/components/app-shell';
import { SignInUnavailable } from '@/components/sign-in-unavailable';
import { listApproved } from '@/lib/account/approved';
import { resolveOwner } from '@/lib/admin/owner';
import { requireAccount } from '@/lib/auth/require';
import { remove } from './actions';
import { ApproveForm } from './approve-form';

export const metadata: Metadata = { title: 'Approved people' };

export const dynamic = 'force-dynamic';

/** Where the owner says who may join. To everyone else this page does not exist. */
export default async function ApprovedPage() {
  const account = await requireAccount();
  if (!account) {
    return (
      <AppShell>
        <AccountLayout title="Approved people">
          <SignInUnavailable />
        </AccountLayout>
      </AppShell>
    );
  }
  if ((await resolveOwner()).state !== 'owner') notFound();

  const people = await listApproved();

  return (
    <AppShell>
      <AccountLayout title="Approved people">
        <section className="group">
          <h2 className="group__title">Approve someone</h2>
          <ApproveForm />
        </section>

        {people.length > 0 ? (
          <section className="group">
            <h2 className="group__title">Approved</h2>
            <div className="rows">
              {people.map((person) => (
                <form key={person.email} action={remove} className="row">
                  <input type="hidden" name="email" value={person.email} />
                  <span className="row__label">{person.email}</span>
                  <span className="row__value">
                    {person.accounts.length === 0 ? 'Not joined yet' : null}
                    {person.accounts.map((joined) => (
                      <span key={joined.id}>
                        Joined as {joined.name}
                        {joined.proved ? null : (
                          <span className="row__note" style={{ display: 'block' }}>
                            They typed this address and have not proved it with Google. Check that it
                            is really them.
                          </span>
                        )}
                      </span>
                    ))}
                  </span>
                  <span className="row__trailing">
                    <button
                      type="submit"
                      className="row__action row__action--danger"
                      aria-label={`Remove ${person.email}`}
                    >
                      Remove
                    </button>
                  </span>
                </form>
              ))}
            </div>
            <p className="group__lead group__lead--after">
              Removing an address stops it from creating an account. It does not delete an account that
              already exists.
            </p>
          </section>
        ) : null}
      </AccountLayout>
    </AppShell>
  );
}
