'use client';

import { useActionState, useState } from 'react';

import { Field, FormAlert } from '@/components/form';
import { approve, type ApproveState } from './actions';

/* Seeded here: a "use server" module may only export async functions. */
const INITIAL: ApproveState = { error: null, added: null };

export function ApproveForm() {
  const [email, setEmail] = useState('');
  const [state, action, pending] = useActionState(
    async (previous: ApproveState, formData: FormData) => {
      const next = await approve(previous, formData);
      if (next.added) setEmail('');
      return next;
    },
    INITIAL,
  );

  return (
    <form action={action} className="stack" noValidate>
      <Field
        label="Email"
        name="email"
        value={email}
        onChange={setEmail}
        autoComplete="off"
        error={state.error ?? undefined}
        hint="Whoever has this address can then create one account."
      />

      <div className="form__actions">
        <button type="submit" className="button button--primary" disabled={pending || !email.trim()}>
          {pending ? 'Approving…' : 'Approve'}
        </button>
      </div>

      {state.added ? <FormAlert tone="success">{state.added} can now create an account.</FormAlert> : null}
    </form>
  );
}
