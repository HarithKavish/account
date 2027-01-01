import type { Email } from './send';
import { ACCOUNT_HOST } from '@/lib/auth/hosts';

/** What is emailed to somebody who asked to join Nexus, in Harith's words. */

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** An address is typed by a stranger and may legally hold any of these. */
const escape = (value: string) => value.replace(/[&<>"']/g, (c) => ESCAPES[c]);

const FONT = "font-family:'Segoe UI',system-ui,-apple-system,Roboto,Helvetica,Arial,sans-serif";
const INK = '#0f172a';
const IMAGES = `https://${ACCOUNT_HOST}/email`;

interface Content {
  /** Who it is for, above the heading. */
  to?: string;
  heading: string;
  paragraphs: string[];
  button?: { label: string; href: string };
  /** Small print under the button. */
  note?: string;
}

/**
 * Tables and inline styles, because mail apps ignore most of the rest. The Nexus
 * mark carries its own dark tile: it is drawn for a dark background.
 */
function html({ to, heading, paragraphs, button, note }: Content): string {
  const row = (content: string, space: number, style: string) =>
    `<tr><td style="padding:0 0 ${space}px;${FONT};${style}">${content}</td></tr>`;

  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<meta name="color-scheme" content="light"><title>${escape(heading)}</title></head>`,
    '<body style="margin:0;padding:0;background:#eef2f8">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#eef2f8"><tr><td align="center" style="padding:32px 12px">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="max-width:520px;background:#ffffff;border:1px solid #dfe6f0;border-radius:24px"><tr><td style="padding:36px 32px 32px">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0">',
    row(
      `<img src="${IMAGES}/nexus.png" width="72" height="72" alt="Nexus" style="display:block;border:0">`,
      28,
      `font-size:20px;font-weight:700;color:${INK}`,
    ),
    // A link of our own, or mail apps turn the address into a blue one.
    to
      ? row(
          `Hey <a href="mailto:${escape(encodeURIComponent(to))}" style="color:${INK};font-weight:600;text-decoration:none">${escape(to)}</a>!`,
          8,
          'font-size:16px;line-height:24px;color:#475569;word-break:break-word',
        )
      : '',
    row(
      `<h1 style="margin:0;${FONT};font-size:28px;line-height:34px;font-weight:700;letter-spacing:-0.5px;color:${INK}">${escape(heading)}</h1>`,
      16,
      '',
    ),
    ...paragraphs.map((text) => row(escape(text), 16, 'font-size:16px;line-height:26px;color:#475569')),
    button
      ? `<tr><td style="padding:12px 0 16px"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="#1d4ed8" style="border-radius:14px;background:#1d4ed8"><a href="${escape(button.href)}" style="display:inline-block;padding:15px 20px;${FONT};font-size:16px;line-height:20px;font-weight:700;color:#ffffff;text-decoration:none">${escape(button.label)}</a></td></tr></table></td></tr>`
      : '',
    note ? row(escape(note), 8, 'font-size:13px;line-height:20px;color:#64748b') : '',
    '<tr><td style="padding:20px 0 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e5eaf2"><tr><td style="padding:24px 0 0">',
    '<table role="presentation" cellpadding="0" cellspacing="0"><tr>',
    `<td style="padding:0 14px 0 0" valign="middle"><img src="${IMAGES}/hk.png" width="48" height="40" alt="" style="display:block;border:0"></td>`,
    `<td valign="middle" style="${FONT};font-size:14px;line-height:20px;color:#64748b">Thanks,<br><strong style="font-size:17px;line-height:24px;font-weight:700;color:${INK}">Harith</strong></td>`,
    '</tr></table></td></tr></table></td></tr>',
    '</table></td></tr></table></td></tr></table></body></html>',
  ].join('');
}

function text({ to, heading, paragraphs, button, note }: Content): string {
  return [
    to && `Hey ${to}!`,
    heading,
    ...paragraphs,
    button && `${button.label}: ${button.href}`,
    note,
    'Thanks,\nHarith',
  ]
    .filter(Boolean)
    .join('\n\n');
}

const email = (to: string, subject: string, content: Content): Omit<Email, 'key'> => ({
  to,
  subject,
  text: text(content),
  html: html(content),
});

export const acceptedEmail = (to: string, link: string, days: number) =>
  email(to, 'Welcome to Nexus', {
    to,
    heading: 'Welcome to Nexus!',
    paragraphs: [
      'We are happy to see you join us!',
      'Please use the below link to complete creating your Nexus account.',
    ],
    button: { label: 'Complete your Nexus Profile', href: link },
    note: `The link works once, and for ${days} days.`,
  });

export const rejectedEmail = (to: string) =>
  email(to, 'Your request to join Nexus', {
    to,
    heading: 'Thanks for your interest in Nexus.',
    paragraphs: [
      'Unfortunately we are not adding any new members as of now.',
      'However, we would be happy for you to join us and would kindly request you to try back after a few weeks.',
    ],
  });

export const createdEmail = (to: string) =>
  email(to, 'Your Nexus account is ready', {
    heading: 'Account created successfully.',
    paragraphs: ['Welcome to Nexus!'],
  });

export const deletedEmail = (to: string) =>
  email(to, 'Your Nexus account is deleted', {
    heading: 'Account deleted successfully.',
    paragraphs: ['We would always love to have you back!'],
  });
