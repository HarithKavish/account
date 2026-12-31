import 'server-only';

import { and, desc, eq, ne, sql } from 'drizzle-orm';

import { getDb, schema } from '@/lib/db/client';
import { normalizeEmail } from './validation';

/**
 * The addresses that may create an account. Kept by the owner.
 *
 * It decides who may *join*, and nothing else: signing in never asks, and taking
 * an address off the list leaves an account made with it alone.
 */

type Database = ReturnType<typeof getDb>;
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Whether an address a provider has proved may join. */
export async function isApproved(address: string): Promise<boolean> {
  const rows = await getDb()
    .select({ email: schema.approvedEmails.email })
    .from(schema.approvedEmails)
    .where(eq(schema.approvedEmails.email, normalizeEmail(address)))
    .limit(1);
  return rows.length === 1;
}

export type TypedAddressVerdict = 'allowed' | 'not_approved' | 'has_account';

/**
 * Whether an address somebody *typed* may join.
 *
 * Typing proves nothing, so it is held to more than a proved one: an address
 * that any account already goes by is refused, or knowing the address of someone
 * here would be enough to make another account. Its real owner is not shut out
 * by that, because arriving through Google proves the address.
 *
 * The approval is locked, so that inside the transaction creating the account two
 * sign-ups with one address take turns, and the second sees the first.
 */
export async function checkTypedAddress(
  db: Database | Transaction,
  address: string,
): Promise<TypedAddressVerdict> {
  const email = normalizeEmail(address);

  const approved = await db
    .select({ email: schema.approvedEmails.email })
    .from(schema.approvedEmails)
    .where(eq(schema.approvedEmails.email, email))
    .for('update');
  if (approved.length === 0) return 'not_approved';

  const [held, linked] = [
    await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(and(eq(schema.users.email, email), ne(schema.users.status, 'deleted')))
      .limit(1),
    await db
      .select({ id: schema.userIdentities.id })
      .from(schema.userIdentities)
      .where(eq(sql`lower(${schema.userIdentities.emailAtLink})`, email))
      .limit(1),
  ];
  return held.length || linked.length ? 'has_account' : 'allowed';
}

export async function approveEmail(address: string): Promise<void> {
  await getDb()
    .insert(schema.approvedEmails)
    .values({ email: normalizeEmail(address) })
    .onConflictDoNothing();
}

export async function removeApproval(address: string): Promise<void> {
  await getDb().delete(schema.approvedEmails).where(eq(schema.approvedEmails.email, address));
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
