import type { Metadata } from 'next';
import Link from 'next/link';

import { AppShell } from '@/components/app-shell';
import { invitedAddress } from '@/lib/account/invites';
import { CompleteForm } from './complete-form';

export const metadata: Metadata = {
  title: 'Complete your account',
  robots: { index: false },
  // The address of this page is the invitation, so no other site is told it.
  referrer: 'same-origin',
};

export default async function CompleteAccountPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { token } = await searchParams;
  const email = typeof token === 'string' ? await invitedAddress(token) : null;

  return (
    <AppShell centered>
      {email && typeof token === 'string' ? (
        <CompleteForm token={token} email={email} />
      ) : (
        <div className="auth-card">
          <div className="auth-card__head">
            <h1 className="auth-card__title">This link no longer works</h1>
            <p className="auth-card__lead">
              It has expired or was already used. If you have made your account, sign in. If not,
              request an invite with the same email and a new link comes to you.
            </p>
          </div>
          <div className="form__actions">
            <Link className="button button--primary button--full" href="/login">
              Sign in
            </Link>
            <Link className="button button--secondary button--full" href="/request_invite">
              Request Invite
            </Link>
          </div>
        </div>
      )}
    </AppShell>
  );
}
