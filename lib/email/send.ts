import 'server-only';

import { createHash } from 'node:crypto';

import { readResendKey } from '@/lib/env';

/**
 * Sending an email, through Resend.
 *
 * It never throws: an answer that could not be sent is something the owner has to
 * see and try again, so the reason comes back as a value to be stored.
 */
const FROM = 'Nexus <no-reply-nexus@harithkavish.com>';
const TIMEOUT_MS = 10_000;

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Sending twice with one key delivers one email. */
  key: string;
}

export type SendProblem = 'not_configured' | 'limit_reached' | 'refused' | 'unreachable';

export async function sendEmail(email: Email): Promise<SendProblem | null> {
  let apiKey: string;
  try {
    apiKey = readResendKey();
  } catch {
    return 'not_configured';
  }

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': email.key,
      },
      body: JSON.stringify({
        from: FROM,
        to: [email.to],
        subject: email.subject,
        text: email.text,
        html: email.html,
        // Gmail files emails with one sender and subject as a single conversation,
        // which hides a new link under an old one, unless this differs. Made from the
        // key, because Resend refuses a repeated key whose content has changed.
        headers: { 'X-Entity-Ref-ID': createHash('sha256').update(email.key).digest('hex') },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.ok) return null;

    // The status only: the body of a refusal can repeat the address.
    console.error('[email] Resend refused a message', { status: response.status });
    if (response.status === 429) return 'limit_reached';
    return response.status >= 500 ? 'unreachable' : 'refused';
  } catch (error) {
    console.error('[email] Resend did not answer', { name: error instanceof Error ? error.name : 'unknown' });
    return 'unreachable';
  }
}
