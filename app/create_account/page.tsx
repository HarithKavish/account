import type { Metadata } from 'next';
import { AppShell } from '@/components/app-shell';
import { isInviteOpen, readInviteToken } from '@/lib/account/invites';
import { AUTH_HOST } from '@/lib/auth/hosts';
import { authPlatform } from '@/lib/config/site';
import { hasGoogleEnv } from '@/lib/env';
import { SignupForm } from './signup-form';

export const metadata: Metadata = {
  title: 'Create your account',
  // The address carries the invitation, so it is given to no other site.
  referrer: 'no-referrer',
};

/**
 * Account creation writes to the real database via a Server Action, so this
 * route must never be statically prerendered.
 */
export const dynamic = 'force-dynamic';

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ invite?: string | string[] }>;
}) {
  const invite = readInviteToken((await searchParams).invite);

  if (!invite || !(await isInviteOpen(invite))) {
    return (
      <AppShell centered>
        <div className="auth-card">
          <div className="auth-card__head">
            <h1 className="auth-card__title">Accounts are by invitation only</h1>
            <p className="auth-card__lead">
              {invite
                ? 'This invitation has been used or has expired. Ask for a new one.'
                : 'To create an account, open the invitation link you were given.'}
            </p>
          </div>
          <div className="form__actions">
            <a className="button button--primary button--full" href={authPlatform.url}>
              Sign in
            </a>
          </div>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell centered>
      <SignupForm
        invite={invite}
        googleUrl={
          hasGoogleEnv() ? `https://${AUTH_HOST}/api/auth/google/start?invite=${invite}` : null
        }
      />
    </AppShell>
  );
}
