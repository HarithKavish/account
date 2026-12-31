import 'server-only';

import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, gt, isNotNull, isNull, or } from 'drizzle-orm';

import { getDb, schema } from '@/lib/db/client';

/**
 * Invitations: the only way a new account comes to exist.
 *
 * The owner makes a link for one person. It creates one account, whichever way
 * that person signs up, and then it is spent. Nothing about it is a credential
 * for an account that already exists, so signing in never involves one.
 */

const INVITE_DAYS = 7;
export const INVITE_NOTE_MAX = 60;

/** 32 random bytes as base64url. Anything else was never an invitation of ours. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** Only the hash is stored: reading the table must not yield a usable invitation. */
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** A token as it arrived in an address, or null if it cannot be one. */
export function readInviteToken(value: unknown): string | null {
  return typeof value === 'string' && TOKEN.test(value) ? value : null;
}

const openInvite = () =>
  and(isNull(schema.invites.usedAt), gt(schema.invites.expiresAt, new Date()));

/** Thrown inside a transaction so that the account it was creating is undone. */
export class InviteUnusableError extends Error {
  constructor() {
    super('This invitation cannot be used.');
    this.name = 'InviteUnusableError';
  }
}

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

/**
 * Spend an invitation on the account being created, in the same transaction.
 *
 * One conditional UPDATE, so two people opening the same link at the same
 * moment cannot both succeed: the second waits for the first and then matches
 * nothing. If the account fails to be created, the invitation is unspent again.
 */
export async function spendInvite(tx: Transaction, token: string, userId: string): Promise<void> {
  const spent = await tx
    .update(schema.invites)
    .set({ usedAt: new Date(), usedBy: userId })
    .where(and(eq(schema.invites.tokenHash, hashToken(token)), openInvite()))
    .returning({ id: schema.invites.id });

  if (spent.length !== 1) throw new InviteUnusableError();
}

/** Whether to show the form at all. `spendInvite` is what actually decides. */
export async function isInviteOpen(token: string): Promise<boolean> {
  const rows = await getDb()
    .select({ id: schema.invites.id })
    .from(schema.invites)
    .where(and(eq(schema.invites.tokenHash, hashToken(token)), openInvite()))
    .limit(1);
  return rows.length === 1;
}

/** Make an invitation. The token is returned here and can never be read again. */
export async function createInvite(note: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await getDb()
    .insert(schema.invites)
    .values({
      tokenHash: hashToken(token),
      note,
      expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
    });
  return token;
}

/** Withdraw an invitation nobody has used. A used one stays for as long as the account does. */
export async function cancelInvite(id: string): Promise<void> {
  await getDb()
    .delete(schema.invites)
    .where(and(eq(schema.invites.id, id), isNull(schema.invites.usedAt)));
}

export interface InviteSummary {
  id: string;
  note: string;
  expiresAt: Date;
  usedAt: Date | null;
  /** Who joined with it, or null while it is unused. */
  joined: string | null;
}

/** Invitations still open, and those that were used. Expired ones are of no interest. */
export async function listInvites(): Promise<InviteSummary[]> {
  const rows = await getDb()
    .select({
      id: schema.invites.id,
      note: schema.invites.note,
      expiresAt: schema.invites.expiresAt,
      usedAt: schema.invites.usedAt,
      firstName: schema.users.firstName,
      lastName: schema.users.lastName,
    })
    .from(schema.invites)
    .leftJoin(schema.users, eq(schema.users.id, schema.invites.usedBy))
    .where(or(isNotNull(schema.invites.usedAt), openInvite()))
    .orderBy(desc(schema.invites.createdAt))
    .limit(100);

  return rows.map(({ firstName, lastName, ...invite }) => ({
    ...invite,
    joined: firstName === null ? null : `${firstName} ${lastName}`.trim(),
  }));
}
