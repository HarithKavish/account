'use server';

import { after } from 'next/server';

import { completeAccount, confirmAccount } from '@/lib/account/invites';
import type { AccountError } from '@/lib/account/types';
import { enter } from '@/lib/auth/enter';

export type CompleteState = { error: AccountError | null };

export async function createNexusAccount(
  _previous: CompleteState,
  formData: FormData,
): Promise<CompleteState> {
  const value = (name: string) => {
    const raw = formData.get(name);
    return typeof raw === 'string' ? raw : '';
  };

  // The address is not read from the form. The link says whose account this is.
  const result = await completeAccount({
    token: value('token'),
    password: value('password'),
    confirmPassword: value('confirmPassword'),
  });
  if (!result.ok) return { error: result.error };

  const account = result.data;
  after(() => confirmAccount(account));
  return enter(account, account.returnTo);
}
