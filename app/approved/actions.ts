'use server';

import { revalidatePath } from 'next/cache';

import { approveEmail, removeApproval } from '@/lib/account/approved';
import { validateEmail } from '@/lib/account/validation';
import { resolveOwner } from '@/lib/admin/owner';

/**
 * Approving addresses and taking them back. Owner only.
 *
 * Each action asks who is calling for itself: an action is an address of its
 * own, reachable without ever loading the page that shows the button.
 */
export interface ApproveState {
  error: string | null;
  added: string | null;
}

export async function approve(_previous: ApproveState, formData: FormData): Promise<ApproveState> {
  if ((await resolveOwner()).state !== 'owner') {
    return { error: 'Only the owner can approve people.', added: null };
  }

  const email = String(formData.get('email') ?? '').trim();
  const problem = validateEmail(email);
  if (problem) return { error: problem, added: null };

  await approveEmail(email);
  revalidatePath('/approved');
  return { error: null, added: email.toLowerCase() };
}

export async function remove(formData: FormData): Promise<void> {
  if ((await resolveOwner()).state !== 'owner') return;

  await removeApproval(String(formData.get('email') ?? ''));
  revalidatePath('/approved');
}
