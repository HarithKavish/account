import type { Metadata } from 'next';

import { AppShell } from '@/components/app-shell';
import { hasGoogleEnv } from '@/lib/env';
import { LoginForm } from './login-form';

export const metadata: Metadata = {
  title: 'Sign in',
};

/** Reads cookies and writes sessions, so it is never prerendered. */
export const dynamic = 'force-dynamic';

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
          {params.error === 'google_unavailable'
            ? 'Signing in with Google is not available right now. Use your user ID and password.'
            : params.error === 'not_approved'
              ? 'This Google address has no invitation yet. If you already have an account, sign in the way you usually do. If not, ask for an invitation on the Create account page.'
              : 'That sign-in did not complete. Please try again.'}
        </p>
      ) : null}
      <LoginForm next={params.next} googleAvailable={hasGoogleEnv()} />
    </AppShell>
  );
}
