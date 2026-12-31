'use client';

import { useActionState, useState } from 'react';

import { Field, FormAlert } from '@/components/form';
import { makeInvite, type InviteState } from './actions';

/* Seeded here: a "use server" module may only export async functions. */
const INITIAL: InviteState = { error: null, link: null, note: null };

export function InviteForm() {
  const [state, action, pending] = useActionState(makeInvite, INITIAL);
  const [note, setNote] = useState('');
  const [copied, setCopied] = useState<string | null>(null);

  return (
    <form action={action} className="stack">
      <Field
        label="Who is it for?"
        name="note"
        value={note}
        onChange={setNote}
        autoComplete="off"
        maxLength={60}
        error={state.error ?? undefined}
        hint="Only you see this. The link makes one account and works for 7 days."
      />

      <div className="form__actions">
        <button type="submit" className="button button--primary" disabled={pending || !note.trim()}>
          {pending ? 'Making the link…' : 'Make an invitation link'}
        </button>
      </div>

      {state.link ? (
        <>
          <FormAlert tone="success">
            Link for {state.note}. Send it only to them. It is shown once, so copy it now.
          </FormAlert>
          <input
            className="field__input"
            aria-label={`Invitation link for ${state.note}`}
            value={state.link}
            readOnly
            onFocus={(event) => event.target.select()}
          />
          <div className="form__actions">
            <button
              type="button"
              className="button button--secondary"
              onClick={() => {
                const link = state.link;
                if (link) navigator.clipboard.writeText(link).then(() => setCopied(link), () => {});
              }}
            >
              {copied === state.link ? 'Copied' : 'Copy the link'}
            </button>
          </div>
        </>
      ) : null}
    </form>
  );
}
