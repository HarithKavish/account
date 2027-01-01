import 'server-only';

import { createHash, randomBytes } from 'node:crypto';
import { and, asc, eq, gt, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';

import { AUTH_HOST } from '@/lib/auth/hosts';
import { getDb, schema } from '@/lib/db/client';
import { acceptedEmail, createdEmail, deletedEmail, rejectedEmail } from '@/lib/email/invites';
import { sendEmail } from '@/lib/email/send';
import { isApproved } from './approved';
import { databaseErrorCode, UNIQUE_VIOLATION } from './database-error';
import { hashPassword } from './password';
import type { Result } from './types';
import {
  hasErrors,
  INVITE_MESSAGE_MAX,
  normalizeEmail,
  toValidationError,
  validateEmail,
  validateNewPassword,
} from './validation';

/**
 * Asking to join, being answered, and turning a yes into an account.
 *
 * The emailed link does two jobs. It is the invitation, and opening it proves the
 * address, so an account made here holds a proved address from the start.
 */

const { inviteRequests, users, userIdentities } = schema;

const LINK_DAYS = 7;
/** How often one address can be sent a fresh link by asking again: anybody can type it. */
const RESEND_MINUTES = 60;
/** An answer still unsent after this long was interrupted, and may be tried again. */
const SENDING_MINUTES = 1;
/** Enough for real interest, few enough that a flood cannot bury the owner. */
const MAX_WAITING = 50;

const minutesAgo = (minutes: number) => sql`now() - ${minutes} * interval '1 minute'`;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

const EXPIRED: Result<never> = {
  ok: false,
  error: {
    code: 'invite_expired',
    message: 'This link has expired or was already used. Request an invite again to get a new one.',
  },
};

const HAS_ACCOUNT: Result<never> = {
  ok: false,
  error: { code: 'email_taken', message: 'This email already has an account. Sign in instead.' },
};

/** An account that answers to this address: one that has proved it, or is connected with it. */
async function provedAccountExists(email: string): Promise<boolean> {
  const db = getDb();
  const [held, linked] = await Promise.all([
    db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.email, email), isNotNull(users.emailVerifiedAt)))
      .limit(1),
    db
      .select({ id: userIdentities.id })
      .from(userIdentities)
      .where(eq(sql`lower(${userIdentities.emailAtLink})`, email))
      .limit(1),
  ]);
  return held.length + linked.length > 0;
}

/* -------------------------------------------------------------------------- */
/* Asking                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Record a request.
 *
 * The answer never says whether the address is known here. Somebody the owner has
 * already approved needs no second decision, so they are sent a link instead; that
 * takes longer than recording a row, so it is handed back to run once the reply is
 * out, or the wait itself would be the tell.
 */
export async function requestInvite(input: {
  email: string;
  message: string;
  returnTo: string;
}): Promise<Result<{ later: (() => Promise<void>) | null }>> {
  const email = normalizeEmail(input.email);
  const problem = validateEmail(email);
  if (problem) {
    return { ok: false, error: { code: 'validation_failed', message: problem, field: 'email' } };
  }
  const message = input.message.trim();
  if (message.length > INVITE_MESSAGE_MAX) {
    return {
      ok: false,
      error: {
        code: 'validation_failed',
        message: `Use at most ${INVITE_MESSAGE_MAX} characters.`,
        field: 'message',
      },
    };
  }

  try {
    const db = getDb();
    // Before the approval is looked at, so a full list refuses everybody alike.
    if ((await db.$count(inviteRequests, eq(inviteRequests.status, 'pending'))) >= MAX_WAITING) {
      return {
        ok: false,
        error: {
          code: 'rate_limited',
          message: 'There are too many requests waiting right now. Please try again in a few days.',
        },
      };
    }

    if (await isApproved(email)) {
      // Takes the place of the insert below, so both answers take as long.
      await db.execute(sql`select 1`);
      return { ok: true, data: { later: () => sendLinkAgain(email, message, input.returnTo) } };
    }

    // A second request changes nothing: anybody can type an address, so only the
    // first message about it is kept.
    await db
      .insert(inviteRequests)
      .values({ email, message, returnTo: input.returnTo })
      .onConflictDoNothing();
    return { ok: true, data: { later: null } };
  } catch (error) {
    console.error('[invites] request failed', { code: databaseErrorCode(error) });
    return {
      ok: false,
      error: {
        code: 'database_unavailable',
        message: 'Could not send your request right now. Please try again.',
      },
    };
  }
}

/** A link for somebody already approved: their first, or a new one for one they lost. */
async function sendLinkAgain(email: string, message: string, returnTo: string): Promise<void> {
  try {
    if (await provedAccountExists(email)) return;

    const link = newLink();
    const accepted = {
      status: 'accepted' as const,
      decidedAt: sql`now()`,
      emailedAt: null,
      emailError: null,
    };
    const [row] = await getDb()
      .insert(inviteRequests)
      .values({ email, message, returnTo, ...accepted, ...link.columns })
      .onConflictDoUpdate({
        target: inviteRequests.email,
        set: { ...accepted, ...link.columns },
        setWhere: or(
          eq(inviteRequests.status, 'pending'),
          lt(inviteRequests.decidedAt, minutesAgo(RESEND_MINUTES)),
        ),
      })
      .returning();
    if (row) await sendAnswer(row, link.token);
  } catch (error) {
    console.error('[invites] sending a link again failed', { code: databaseErrorCode(error) });
  }
}

/* -------------------------------------------------------------------------- */
/* Answering                                                                   */
/* -------------------------------------------------------------------------- */

export type Decision = 'accept' | 'reject';

export interface InviteRequest {
  id: string;
  email: string;
  message: string;
  createdAt: string;
  /** What was decided, when the answer could not be sent. Null while it waits. */
  decision: Decision | null;
  emailError: string | null;
  /** An account already goes by this address. */
  hasAccount: boolean;
}

const unsent = and(
  isNull(inviteRequests.emailedAt),
  or(
    isNotNull(inviteRequests.emailError),
    lt(inviteRequests.decidedAt, minutesAgo(SENDING_MINUTES)),
  ),
);

/** Everything that still needs the owner: waiting requests, and answers that did not go out. */
export async function listRequests(): Promise<InviteRequest[]> {
  const db = getDb();

  // An answer as old as a link lasts is finished with, sent or not: some addresses
  // never take an email. Asking again starts over.
  await db.delete(inviteRequests).where(lt(inviteRequests.decidedAt, minutesAgo(LINK_DAYS * 24 * 60)));

  const rows = await db
    .select({
      request: inviteRequests,
      // Named tables: Drizzle leaves the table off a column here, and an address
      // compared with itself always matches.
      hasAccount: sql<boolean>`(
        exists (select 1 from users u where u.email = invite_requests.email)
        or exists (select 1 from user_identities i where lower(i.email_at_link) = invite_requests.email)
      )`,
    })
    .from(inviteRequests)
    .where(or(eq(inviteRequests.status, 'pending'), unsent))
    .orderBy(asc(inviteRequests.createdAt));

  return rows.map(({ request, hasAccount }) => ({
    id: request.id,
    email: request.email,
    message: request.message,
    createdAt: request.createdAt.toISOString(),
    decision: request.status === 'pending' ? null : request.status === 'accepted' ? 'accept' : 'reject',
    emailError: request.status === 'pending' ? null : (request.emailError ?? 'interrupted'),
    hasAccount,
  }));
}

export type DecisionOutcome =
  | { outcome: 'sent' }
  | { outcome: 'not_sent'; emailError: string }
  /** Answered already, or no such request. */
  | { outcome: 'gone' };

/**
 * Answer a request, or send an answer that did not go out.
 *
 * One UPDATE decides who acts, so two taps send one email. Once decided, only the
 * same decision may be tried again: the email may have left before its failure was
 * reported, and a yes followed by a no is worse than either.
 */
export async function decide(id: string, decision: Decision): Promise<DecisionOutcome> {
  const status = decision === 'accept' ? 'accepted' : 'rejected';
  const link = decision === 'accept' ? newLink() : null;

  const row = await getDb().transaction(async (tx) => {
    const [claimed] = await tx
      .update(inviteRequests)
      .set({ status, decidedAt: sql`now()`, emailError: null, ...link?.columns })
      .where(
        and(
          eq(inviteRequests.id, id),
          or(eq(inviteRequests.status, 'pending'), and(eq(inviteRequests.status, status), unsent)),
        ),
      )
      .returning();
    if (claimed && decision === 'accept') {
      await tx.insert(schema.approvedEmails).values({ email: claimed.email }).onConflictDoNothing();
    }
    return claimed;
  });

  if (!row) return { outcome: 'gone' };
  const emailError = await sendAnswer(row, link?.token ?? null);
  return emailError ? { outcome: 'not_sent', emailError } : { outcome: 'sent' };
}

function newLink() {
  const token = randomBytes(32).toString('base64url');
  return {
    token,
    columns: {
      tokenHash: hashToken(token),
      tokenExpiresAt: sql`now() + ${LINK_DAYS} * interval '1 day'`,
    },
  };
}

/** A token means yes. Without one the answer is no. */
async function sendAnswer(
  row: typeof inviteRequests.$inferSelect,
  token: string | null,
): Promise<string | null> {
  const db = getDb();
  const emailError = await sendEmail(
    token
      ? {
          ...acceptedEmail(row.email, `https://${AUTH_HOST}/complete_account?token=${token}`, LINK_DAYS),
          key: `invite-${row.tokenHash}`,
        }
      : { ...rejectedEmail(row.email), key: `invite-${row.id}-rejected` },
  );

  if (emailError) {
    await db.update(inviteRequests).set({ emailError }).where(eq(inviteRequests.id, row.id));
  } else if (token) {
    await db.update(inviteRequests).set({ emailedAt: sql`now()` }).where(eq(inviteRequests.id, row.id));
  } else {
    await db.delete(inviteRequests).where(eq(inviteRequests.id, row.id));
  }
  return emailError;
}

/* -------------------------------------------------------------------------- */
/* Joining                                                                     */
/* -------------------------------------------------------------------------- */

const liveToken = (token: string) =>
  and(
    eq(inviteRequests.tokenHash, hashToken(token)),
    eq(inviteRequests.status, 'accepted'),
    gt(inviteRequests.tokenExpiresAt, sql`now()`),
    // Taking an approval back ends the link too, even one that was just being sent.
    sql`exists (select 1 from approved_emails a where a.email = invite_requests.email)`,
  );

/**
 * The address a link is for, or null if the link is no use.
 *
 * Looking does not spend it. Mail scanners open links before people do.
 */
export async function invitedAddress(token: string): Promise<string | null> {
  if (!token) return null;
  const [row] = await getDb()
    .select({ email: inviteRequests.email })
    .from(inviteRequests)
    .where(liveToken(token))
    .limit(1);
  return row?.email ?? null;
}

/** Tells somebody their account exists. Nothing waits on it, so a failure is only logged. */
export async function confirmAccount(account: { id: string; email: string }): Promise<void> {
  await sendEmail({ ...createdEmail(account.email), key: `account-${account.id}-created` });
}

/** The same for an account that is gone. */
export async function confirmDeletion(account: { id: string; email: string }): Promise<void> {
  await sendEmail({ ...deletedEmail(account.email), key: `account-${account.id}-deleted` });
}

export interface NewAccount {
  id: string;
  email: string;
  name: string;
  returnTo: string;
}

export async function completeAccount(input: {
  token: string;
  password: string;
  confirmPassword: string;
}): Promise<Result<NewAccount>> {
  const errors = validateNewPassword(input.password, input.confirmPassword);
  if (hasErrors(errors)) return { ok: false, error: toValidationError(errors) };

  try {
    // Before the hash, which is deliberately slow and should cost a stranger's guess nothing.
    const email = await invitedAddress(input.token);
    if (!email) return EXPIRED;
    if (await provedAccountExists(email)) return HAS_ACCOUNT;

    const passwordHash = await hashPassword(input.password);
    // Nobody asked for a name, so the address stands in for one until they change it.
    const name = email.split('@')[0];

    return await getDb().transaction(async (tx): Promise<Result<NewAccount>> => {
      // Taking the row is what spends the link: a second submission finds nothing.
      const [invite] = await tx
        .delete(inviteRequests)
        .where(liveToken(input.token))
        .returning({ email: inviteRequests.email, returnTo: inviteRequests.returnTo });
      if (!invite) return EXPIRED;

      const [user] = await tx
        .insert(users)
        .values({
          email: invite.email,
          emailVerifiedAt: sql`now()`,
          passwordHash,
          firstName: name,
          lastName: name,
        })
        .returning({ id: users.id });
      await tx.insert(schema.accountEvents).values({
        userId: user.id,
        type: 'account_created',
        metadata: { via: 'invite' },
      });
      return { ok: true, data: { id: user.id, email: invite.email, name, returnTo: invite.returnTo } };
    });
  } catch (error) {
    // They joined another way, with Google, between the check and the insert.
    if (databaseErrorCode(error) === UNIQUE_VIOLATION) return HAS_ACCOUNT;

    // Without its message: a failed query quotes its values, the hash among them.
    console.error('[invites] completing an account failed', { code: databaseErrorCode(error) });
    return {
      ok: false,
      error: {
        code: 'database_unavailable',
        message: 'Could not create your account right now. Please try again.',
      },
    };
  }
}
