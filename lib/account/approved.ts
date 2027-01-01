import 'server-only';

import { and, desc, eq } from 'drizzle-orm';

import { getDb, schema } from '@/lib/db/client';
import { normalizeEmail } from './validation';

/**
 * The addresses that may create an account. Kept by the owner.
 *
 * It decides who may *join*, and nothing else: signing in never asks, and taking
 * an address off the list leaves an account made with it alone.
 */

/** Whether an address a provider has proved may join. */
export async function isApproved(address: string): Promise<boolean> {
  const rows = await getDb()
    .select({ email: schema.approvedEmails.email })
    .from(schema.approvedEmails)
    .where(eq(schema.approvedEmails.email, normalizeEmail(address)))
    .limit(1);
  return rows.length === 1;
}

export async function approveEmail(address: string): Promise<void> {
  await getDb()
    .insert(schema.approvedEmails)
    .values({ email: normalizeEmail(address) })
    .onConflictDoNothing();
}

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

/** Takes back the approval, and with it any invitation link that has not been used. */
export async function withdrawApproval(tx: Transaction, address: string): Promise<void> {
  const { approvedEmails, inviteRequests } = schema;
  await tx.delete(approvedEmails).where(eq(approvedEmails.email, address));
  await tx
    .delete(inviteRequests)
    .where(and(eq(inviteRequests.email, address), eq(inviteRequests.status, 'accepted')));
}

export async function removeApproval(address: string): Promise<void> {
  await getDb().transaction((tx) => withdrawApproval(tx, address));
}

export interface ApprovedPerson {
  email: string;
  /** Who joined with it. More than one if somebody typed it before its owner proved it. */
  accounts: { id: string; name: string; proved: boolean }[];
}

export async function listApproved(): Promise<ApprovedPerson[]> {
  const rows = await getDb()
    .select({
      email: schema.approvedEmails.email,
      id: schema.users.id,
      firstName: schema.users.firstName,
      lastName: schema.users.lastName,
      verifiedAt: schema.users.emailVerifiedAt,
    })
    .from(schema.approvedEmails)
    .leftJoin(schema.users, eq(schema.users.email, schema.approvedEmails.email))
    .orderBy(desc(schema.approvedEmails.createdAt), schema.approvedEmails.email);

  const people = new Map<string, ApprovedPerson>();
  for (const row of rows) {
    const person = people.get(row.email) ?? { email: row.email, accounts: [] };
    people.set(row.email, person);
    if (row.id) {
      person.accounts.push({
        id: row.id,
        name: `${row.firstName} ${row.lastName}`.trim(),
        proved: row.verifiedAt !== null,
      });
    }
  }
  return [...people.values()];
}
