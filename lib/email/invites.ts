import type { Email } from './send';

/** The two answers to somebody who asked to join Nexus, in Harith's words. */

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** An address is typed by a stranger and may legally hold any of these. */
const escape = (value: string) => value.replace(/[&<>"']/g, (c) => ESCAPES[c]);

function page(paragraphs: string[]): string {
  return [
    '<!doctype html><html lang="en"><body style="margin:0;padding:24px;background:#ffffff">',
    '<div style="max-width:520px;margin:0 auto;font:16px/1.6 system-ui,-apple-system,\'Segoe UI\',Roboto,sans-serif;color:#1c1c1e">',
    ...paragraphs.map((p) => `<p style="margin:0 0 16px">${p}</p>`),
    '</div></body></html>',
  ].join('');
}

export function acceptedEmail(to: string, link: string, days: number): Omit<Email, 'key'> {
  const opening = 'Welcome to Nexus! We are happy to see you join us!';
  const ask = 'Please use the below link to complete creating your Nexus account.';
  const expiry = `The link works once, and for ${days} days.`;
  return {
    to,
    subject: 'Welcome to Nexus',
    text: [`Hey ${to}!`, opening, ask, `Complete your Nexus Profile: ${link}`, expiry, 'Thanks,\nHarith'].join('\n\n'),
    html: page([
      `Hey ${escape(to)}!`,
      opening,
      ask,
      `<a href="${escape(link)}" style="display:inline-block;padding:12px 22px;border-radius:999px;background:#1c1c1e;color:#ffffff;font-weight:600;text-decoration:none">Complete your Nexus Profile</a>`,
      expiry,
      'Thanks,<br>Harith',
    ]),
  };
}

export function rejectedEmail(to: string): Omit<Email, 'key'> {
  const thanks =
    'Thanks for your interest in Nexus. Unfortunately we are not adding any new members as of now.';
  const later =
    'However, we would be happy for you to join us and would kindly request you to try back after a few weeks.';
  return {
    to,
    subject: 'Your request to join Nexus',
    text: [`Hey ${to}!`, thanks, later, 'Thanks,\nHarith'].join('\n\n'),
    html: page([`Hey ${escape(to)}!`, thanks, later, 'Thanks,<br>Harith']),
  };
}
