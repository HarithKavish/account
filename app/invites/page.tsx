import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { AccountLayout } from '@/components/account-layout';
import { AppShell } from '@/components/app-shell';
import { SignInUnavailable } from '@/components/sign-in-unavailable';
import { listInvites } from '@/lib/account/invites';
import { resolveOwner } from '@/lib/admin/owner';
import { requireAccount } from '@/lib/auth/require';
import { withdrawInvite } from './actions';
import { InviteForm } from './invite-form';

export const metadata: Metadata = { title: 'Invitations' };

export const dynamic = 'force-dynamic';

const day = (date: Date) =>
  date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' });

/** Where the owner lets someone in. To everyone else this page does not exist. */
export default async function InvitesPage() {
  const account = await requireAccount();
  if (!account) {
    return (
      <AppShell>
        <AccountLayout title="Invitations">
          <SignInUnavailable />
        </AccountLayout>
      </AppShell>
    );
  }
  if ((await resolveOwner()).state !== 'owner') notFound();

  const invites = await listInvites();
  const open = invites.filter((invite) => !invite.usedAt);
  const used = invites.filter((invite) => invite.usedAt);

  return (
    <AppShell>
      <AccountLayout title="Invitations">
        <section className="group">
          <h2 className="group__title">Invite someone</h2>
          <InviteForm />
        </section>

        {open.length > 0 ? (
          <section className="group">
            <h2 className="group__title">Not used yet</h2>
            <div className="rows">
              {open.map((invite) => (
                <form key={invite.id} action={withdrawInvite} className="row">
                  <input type="hidden" name="id" value={invite.id} />
                  <span className="row__label">{invite.note}</span>
                  <span className="row__value">Works until {day(invite.expiresAt)}</span>
                  <span className="row__trailing">
                    <button type="submit" className="row__action row__action--danger">
                      Cancel
                    </button>
                  </span>
                </form>
              ))}
            </div>
          </section>
        ) : null}

        {used.length > 0 ? (
          <section className="group">
            <h2 className="group__title">Joined</h2>
            <div className="rows">
              {used.map((invite) => (
                <div key={invite.id} className="row">
                  <span className="row__label">{invite.note}</span>
                  <span className="row__value">
                    {invite.joined}
                    {invite.usedAt ? (
                      <span className="row__note">Joined on {day(invite.usedAt)}</span>
                    ) : null}
                  </span>
                  <span className="row__trailing" />
                </div>
              ))}
            </div>
          </section>
        ) : null}
      </AccountLayout>
    </AppShell>
  );
}
