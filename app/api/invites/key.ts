import 'server-only';

import { createHash, timingSafeEqual } from 'node:crypto';

import { readInvitesKey } from '@/lib/env';

/**
 * Whether the caller is the hub.
 *
 * The hub has already checked that it is speaking to the owner. This is what
 * stops anybody else from asking the same of us. Without a key configured nobody
 * gets in.
 */
export function fromHub(request: Request): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  try {
    const expected = `Bearer ${readInvitesKey()}`;
    return timingSafeEqual(digest(request.headers.get('authorization') ?? ''), digest(expected));
  } catch {
    return false;
  }
}

export function reply(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}
