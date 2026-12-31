'use client';

import { useActionState, useState } from 'react';

import { BrandMark } from '@/components/brand';
import { Field, FormAlert, SubmitButton, TextArea } from '@/components/form';
import { EMAIL_MAX, INVITE_MESSAGE_MAX } from '@/lib/account/validation';
import { sendRequest, type RequestState } from './actions';

const initial: RequestState = { sentTo: null, error: null };

const MESSAGE = 'Hey Harith! I would like to join Nexus. Could you please send me an invite?';

export function RequestForm({ next }: { next?: string }) {
  const [state, action, pending] = useActionState(sendRequest, initial);
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState(MESSAGE);

  const signIn = next ? `/login?next=${encodeURIComponent(next)}` : '/login';
  const errorFor = (field: string) => (state.error?.field === field ? state.error.message : undefined);

  return (
    <>
      <div className="auth-brand">
        <BrandMark className="auth-brand__mark" />
      </div>

      <div className="auth-card">
        {state.sentTo ? (
          <div className="auth-card__head" role="status">
            <h1 className="auth-card__title">Request sent</h1>
            <p className="auth-card__lead">
              Harith will look at it, and the answer goes to <strong>{state.sentTo}</strong>. Check
              your spam folder too.
            </p>
          </div>
        ) : (
          <>
            <div className="auth-card__head">
              <h1 className="auth-card__title">Request an invite</h1>
              <p className="auth-card__lead">Share us the email id which you like to use for Nexus.</p>
            </div>

            {state.error && !state.error.field ? <FormAlert>{state.error.message}</FormAlert> : null}

            <form className="form" action={action}>
              {next ? <input type="hidden" name="next" value={next} /> : null}
              <Field
                label="Email"
                name="email"
                type="email"
                value={email}
                onChange={setEmail}
                autoComplete="email"
                maxLength={EMAIL_MAX}
                error={errorFor('email')}
              />
              <TextArea
                label="A short message for Harith"
                name="message"
                value={message}
                onChange={setMessage}
                maxLength={INVITE_MESSAGE_MAX}
                error={errorFor('message')}
              />
              <div className="form__actions">
                <SubmitButton pending={pending} pendingLabel="Sending…">
                  Request Invite
                </SubmitButton>
              </div>
            </form>
          </>
        )}

        <p className="auth-card__footer">
          Already have an account? <a href={signIn}>Sign in</a>
        </p>
      </div>
    </>
  );
}
