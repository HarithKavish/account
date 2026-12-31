import type { Metadata } from 'next';

import { AppShell } from '@/components/app-shell';
import { hasGoogleEnv } from '@/lib/env';
import { LoginForm } from './login-form';

export const metadata: Metadata = {
  title: 'Sign in',
};

/** Reads cookies and writes sessions, so it is never prerendered. */
export const dynamic = 'force-dynamic';

const ERRORS: Record<string, string> = {
  google_unavailable:
    'Signing in with Google is not available right now. Use your user ID and password.',
  invitation_required:
    'There is no HarithKavish Account for that Google account, and new accounts are by invitation only. If you have an invitation, open its link again and choose Google there; it may have expired. If you already have an account, sign in with your user ID or passkey.',
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const params = await searchParams;

  return (
    <AppShell centered>
      {params.error ? (
        <p role="alert" className="form-error">
          {ERRORS[params.error] ?? 'That sign-in did not complete. Please try again.'}
        </p>
      ) : null}
      <LoginForm next={params.next} googleAvailable={hasGoogleEnv()} />
    </AppShell>
  );
}
