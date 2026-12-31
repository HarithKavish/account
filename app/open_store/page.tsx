import type { Metadata } from 'next';

import { AppShell } from '@/components/app-shell';

export const metadata: Metadata = {
  title: 'Your account is ready',
};

/**
 * Opens the Store app, or its website where the app is not installed.
 *
 * A page with a button, because a browser only opens an app for a tap. The Store
 * already answers to this address when Nexus sends somebody back to it.
 */
const STORE =
  'intent://connected/#Intent;scheme=com.harithkavish.store;package=com.harithkavish.store;' +
  'S.browser_fallback_url=https%3A%2F%2Fstore.harithkavish.com;end';

export default function OpenStorePage() {
  return (
    <AppShell centered>
      <div className="auth-card">
        <div className="auth-card__head">
          <h1 className="auth-card__title">Your account is ready</h1>
          <p className="auth-card__lead">Go back to the Store and tap Sign in.</p>
        </div>
        <div className="form__actions">
          <a className="button button--primary button--full" href={STORE}>
            Open the Store
          </a>
        </div>
      </div>
    </AppShell>
  );
}
