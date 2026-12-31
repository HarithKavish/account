'use client';

import { useActionState, useState } from 'react';

import { Field } from '@/components/form';
import { PasskeyButton } from './passkey-button';
import { signInWithPassword, type LoginState } from './actions';

const initial: LoginState = { error: null };

/**
 * The ecosystem's front door.
 *
 * Order is deliberate. A HarithKavish account is the identity, so the form for
 * one comes first. Asking for an invite is the next thing someone without one
 * needs. Google is last, and it is a way of proving a HarithKavish account
 * rather than an alternative to having one — which is why every surface sends
 * people here rather than to Google directly.
 */
export function LoginForm({
  next,
  googleAvailable = true,
}: {
  next?: string;
  /**
   * Offered only where it is configured. A button that leads to a server error
   * is worse than no button: it looks like the way in, and is not.
   */
  googleAvailable?: boolean;
}) {
  const [state, action, pending] = useActionState(signInWithPassword, initial);
  const [userId, setUserId] = useState('');
  const [password, setPassword] = useState('');

  const withNext = (path: string) =>
    next ? `${path}?next=${encodeURIComponent(next)}` : path;

  return (
    <div className="stack" style={{ maxWidth: '26rem', width: '100%' }}>
      <div className="section-head">
        <h1 className="section-head__title">Sign in to Nexus</h1>
        <p className="section-head__lead">
          One account for everything on harithkavish.com.
        </p>
      </div>

      <form action={action} className="stack">
        {next ? <input type="hidden" name="next" value={next} /> : null}

        {/* The product's own field, so the sign-in page inherits its label,
            error wiring and password reveal rather than restating them. */}
        <Field
          label="Email or user ID"
          name="userId"
          value={userId}
          onChange={setUserId}
          autoComplete="username"
          autoFocus
        />

        <Field
          label="Password"
          name="password"
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
        />

        {state.error ? (
          <p role="alert" className="form-error">
            {state.error}
          </p>
        ) : null}

        <button type="submit" className="button button--primary" disabled={pending}>
          {pending ? 'Signing in…' : 'Sign in'}
        </button>
      </form>

      <p className="subtitle" style={{ textAlign: 'center' }}>
        Not a Nexus user yet?
      </p>
      <a className="button button--secondary" href={withNext('/request_invite')}>
        Request Invite
      </a>

      <div className="login-divider" role="separator">
        <span>or</span>
      </div>

      {/* Nothing typed first: the browser offers whatever passkeys it holds. */}
      <PasskeyButton next={next} />

      {googleAvailable ? (
        <a className="button button--secondary" href={withNext('/api/auth/google/start')}>
          Sign in with Google
        </a>
      ) : null}
    </div>
  );
}
