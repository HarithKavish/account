'use client';

import { useActionState, useState } from 'react';

import { BrandMark } from '@/components/brand';
import { Field, FormAlert, SubmitButton } from '@/components/form';
import { PASSWORD_MAX, PASSWORD_MIN, passwordStrength } from '@/lib/account/validation';
import { createNexusAccount, type CompleteState } from './actions';

const initial: CompleteState = { error: null };

const STRENGTH_LABEL = {
  short: `Use at least ${PASSWORD_MIN} characters.`,
  weak: 'Long enough. A longer phrase is stronger than added symbols.',
  fair: 'Good.',
  strong: 'Strong.',
} as const;

export function CompleteForm({ token, email }: { token: string; email: string }) {
  const [state, action, pending] = useActionState(createNexusAccount, initial);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const errorFor = (field: string) => (state.error?.field === field ? state.error.message : undefined);

  return (
    <>
      <div className="auth-brand">
        <BrandMark className="auth-brand__mark" />
      </div>

      <div className="auth-card">
        <div className="auth-card__head">
          <h1 className="auth-card__title">Complete your Nexus Profile</h1>
          <p className="auth-card__lead">Choose a password and your account is ready.</p>
        </div>

        {state.error && !state.error.field ? (
          <FormAlert>
            {state.error.message}
            {state.error.code === 'email_taken' ? (
              <>
                {' '}
                <a href="/login">Sign in</a>
              </>
            ) : null}
          </FormAlert>
        ) : null}

        <form className="form" action={action}>
          <input type="hidden" name="token" value={token} />
          {/* Read-only rather than disabled, so a password manager saves it with the password. */}
          <Field
            label="Email"
            name="email"
            type="email"
            value={email}
            readOnly
            autoComplete="username"
            hint="You sign in with this address."
          />
          <Field
            label="Create password"
            name="password"
            type="password"
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            maxLength={PASSWORD_MAX}
            hint={STRENGTH_LABEL[passwordStrength(password)]}
            error={errorFor('password')}
            autoFocus
          />
          <Field
            label="Confirm password"
            name="confirmPassword"
            type="password"
            value={confirmPassword}
            onChange={setConfirmPassword}
            autoComplete="new-password"
            maxLength={PASSWORD_MAX}
            error={errorFor('confirmPassword')}
          />
          <div className="form__actions">
            <SubmitButton pending={pending} pendingLabel="Creating…">
              Create Nexus Account
            </SubmitButton>
          </div>
        </form>
      </div>
    </>
  );
}
