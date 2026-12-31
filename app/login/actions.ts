'use server';

import { verifyAccountPassword } from '@/lib/account/identity';
import { checkLoginRateLimit } from '@/lib/account/rate-limit';
import { enter } from '@/lib/auth/enter';

export interface LoginState {
  error: string | null;
}

/**
 * Password sign-in.
 *
 * One message for every failure. Distinguishing "no such user" from "wrong
 * password" — or from "that account signs in with Google" — tells an attacker
 * which accounts exist and how to attack them.
 */
export async function signInWithPassword(
  _previous: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const userId = String(formData.get('userId') ?? '');
  const password = String(formData.get('password') ?? '');

  if (!userId || !password) {
    return { error: 'Enter your email or user ID, and your password.' };
  }

  // The same words whether or not the account exists.
  const limit = await checkLoginRateLimit(userId);
  if (!limit.allowed) {
    return {
      error:
        limit.reason === 'limited'
          ? `Too many attempts. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} min.`
          : 'Could not sign you in right now. Please try again.',
    };
  }

  const profile = await verifyAccountPassword(userId, password);
  if (!profile) {
    return { error: 'Those details do not match an account.' };
  }

  return enter(
    { id: profile.id, name: `${profile.firstName} ${profile.lastName}`.trim() },
    String(formData.get('next') ?? '') || null,
  );
}
