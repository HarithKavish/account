'use server';

import { after } from 'next/server';

import { requestInvite } from '@/lib/account/invites';
import { checkSignupRateLimit } from '@/lib/account/rate-limit';
import type { AccountError } from '@/lib/account/types';
import { startedAt } from '@/lib/auth/flow';

export type RequestState = { sentTo: string | null; error: AccountError | null };

/** Anybody may call this, so it is counted before it does anything. */
export async function sendRequest(_previous: RequestState, formData: FormData): Promise<RequestState> {
  const value = (name: string) => {
    const raw = formData.get(name);
    return typeof raw === 'string' ? raw : '';
  };
  const failed = (error: AccountError): RequestState => ({ sentTo: null, error });

  const limit = await checkSignupRateLimit();
  if (!limit.allowed) {
    if (limit.reason === 'unavailable') {
      return failed({
        code: 'rate_limit_unavailable',
        message: 'Requests are temporarily unavailable. Please try again shortly.',
      });
    }
    const minutes = Math.ceil(limit.retryAfterSeconds / 60);
    return failed({
      code: 'rate_limited',
      message: `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
    });
  }

  const email = value('email');
  const result = await requestInvite({
    email,
    message: value('message'),
    returnTo: startedAt(value('next') || null),
  });
  if (!result.ok) return failed(result.error);

  if (result.data.later) after(result.data.later);
  return { sentTo: email.trim(), error: null };
}
