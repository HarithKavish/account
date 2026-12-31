'use server';

import { revalidatePath } from 'next/cache';

import { INVITE_NOTE_MAX, cancelInvite, createInvite } from '@/lib/account/invites';
import { resolveOwner } from '@/lib/admin/owner';
import { ACCOUNT_HOST } from '@/lib/auth/hosts';

/**
 * Making and withdrawing invitations. Owner only.
 *
 * Each action asks who is calling for itself: an action is an address of its
 * own, reachable without ever loading the page that shows the button. Next's
 * Origin check on Server Actions is what stops another site from calling it
 * with the owner's session.
 */
export interface InviteState {
  error: string | null;
  link: string | null;
  note: string | null;
}

export async function makeInvite(_previous: InviteState, formData: FormData): Promise<InviteState> {
  const refused = (error: string): InviteState => ({ error, link: null, note: null });

  if ((await resolveOwner()).state !== 'owner') return refused('Only the owner can invite people.');

  const note = String(formData.get('note') ?? '').trim();
  if (!note) return refused('Write who this invitation is for.');
  if (note.length > INVITE_NOTE_MAX) return refused(`Use ${INVITE_NOTE_MAX} characters or fewer.`);

  const token = await createInvite(note);
  revalidatePath('/invites');
  return { error: null, link: `https://${ACCOUNT_HOST}/create_account?invite=${token}`, note };
}

export async function withdrawInvite(formData: FormData): Promise<void> {
  if ((await resolveOwner()).state !== 'owner') return;

  const id = String(formData.get('id') ?? '');
  // Not a UUID would be a database error rather than a miss.
  if (!/^[0-9a-f-]{36}$/i.test(id)) return;

  await cancelInvite(id);
  revalidatePath('/invites');
}
