import 'server-only';

import { eq } from 'drizzle-orm';
import { getDb, schema } from '@/lib/db/client';
import { checkTypedAddress, type TypedAddressVerdict } from './approved';
import { hashPassword } from './password';
import { checkSignupRateLimit } from './rate-limit';
import type { AccountProfile, CreateAccountInput, Result } from './types';
import {
  hasErrors,
  normalizeEmail,
  normalizeName,
  normalizeUserId,
  toValidationError,
  validateCreateAccount,
} from './validation';

/** Postgres unique-violation. */
const UNIQUE_VIOLATION = '23505';

function toProfile(row: typeof schema.users.$inferSelect): AccountProfile {
  // Constructed field by field so a schema change can never accidentally
  // spread `passwordHash` into something the client receives.
  return {
    id: row.id,
    userId: row.userId ?? null,
    accountType: row.accountType,
    email: row.email,
    emailVerified: row.emailVerifiedAt !== null,
    firstName: row.firstName,
    lastName: row.lastName,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Postgres' own error code. Drizzle wraps the driver's error, so it may sit one level down. */
function databaseErrorCode(error: unknown): string | null {
  for (let current = error; current instanceof Error; current = current.cause) {
    if ('code' in current && typeof current.code === 'string') return current.code;
  }
  return null;
}

const takenError = (userId: string): Result<never> => ({
  ok: false,
  error: {
    code: 'user_id_taken',
    message: `"${userId}" is already taken. Try another user ID.`,
    field: 'userId',
  },
});

const ADDRESS_REFUSALS: Record<Exclude<TypedAddressVerdict, 'allowed'>, Result<never>> = {
  not_approved: {
    ok: false,
    error: {
      code: 'not_approved',
      message: 'This email has no invitation yet. You can ask Harith for one below.',
      field: 'email',
    },
  },
  has_account: {
    ok: false,
    error: {
      code: 'email_taken',
      message: 'This email already has an account. Sign in instead.',
      field: 'email',
    },
  },
};

/** Thrown inside the transaction, so that the account it was creating is undone. */
class AddressRefusedError extends Error {
  constructor(readonly refusal: Result<never>) {
    super('This address may not create an account.');
  }
}

/**
 * Is this user ID free? Advisory only — the unique index is what actually
 * guarantees it, since another signup can land between this check and the
 * insert.
 */
export async function isUserIdAvailable(rawUserId: string): Promise<boolean> {
  const userId = normalizeUserId(rawUserId);
  const db = getDb();
  const existing = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.userId, userId))
    .limit(1);
  return existing.length === 0;
}

/**
 * Creates a real account.
 *
 * Deliberately does NOT establish any kind of session: the Account Platform has
 * no login. Authentication happens at auth.harithkavish.com.
 */
export async function createAccount(input: CreateAccountInput): Promise<Result<AccountProfile>> {
  // 1. Server-side validation. The client validates too, for speed of feedback,
  //    but this is the authoritative check.
  const errors = validateCreateAccount(input);
  if (hasErrors(errors)) {
    return { ok: false, error: toValidationError(errors) };
  }

  // 2. Rate limit before doing any expensive work. Argon2 is deliberately slow,
  //    so hashing first would itself be the denial-of-service.
  const limit = await checkSignupRateLimit();
  if (!limit.allowed) {
    if (limit.reason === 'unavailable') {
      return {
        ok: false,
        error: {
          code: 'rate_limit_unavailable',
          message: 'Account creation is temporarily unavailable. Please try again shortly.',
        },
      };
    }
    const minutes = Math.ceil(limit.retryAfterSeconds / 60);
    return {
      ok: false,
      error: {
        code: 'rate_limited',
        message: `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
      },
    };
  }

  const email = normalizeEmail(input.email);
  const userId = normalizeUserId(input.userId);
  const firstName = normalizeName(input.firstName);
  const lastName = normalizeName(input.lastName);

  try {
    const db = getDb();

    // 3. Only an approved address. Checked here so that nobody else costs a
    //    password hash; the same check below is what actually decides.
    const early = await checkTypedAddress(db, email);
    if (early !== 'allowed') return ADDRESS_REFUSALS[early];

    // 4. Friendly pre-check so the common case gets a clear message rather than
    //    a constraint error. Not relied upon for correctness.
    if (!(await isUserIdAvailable(userId))) {
      return takenError(userId);
    }

    const passwordHash = await hashPassword(input.password);

    // 5. The account and its creation event are written together: an account
    //    with no audit trail, or an event for an account that failed to insert,
    //    would both be wrong.
    const created = await db.transaction(async (tx) => {
      const verdict = await checkTypedAddress(tx, email);
      if (verdict !== 'allowed') throw new AddressRefusedError(ADDRESS_REFUSALS[verdict]);

      const [row] = await tx
        .insert(schema.users)
        /*
         * Stored, and deliberately not marked verified.
         *
         * Nothing here has proved this address — no message is sent, and typing
         * it proves only that it was typed. It stays unproved until a provider
         * asserts it for this account, which is what makes it safe for the
         * address to be matched on at all.
         */
        .values({ userId, passwordHash, firstName, lastName, email })
        .returning();

      await tx.insert(schema.accountEvents).values({
        userId: row.id,
        type: 'account_created',
        // Non-sensitive context only — never credential material.
        metadata: { source: 'account_platform_signup' },
      });

      return row;
    });

    return { ok: true, data: toProfile(created) };
  } catch (error) {
    if (error instanceof AddressRefusedError) return error.refusal;

    // The unique index is the real guarantee; this catches the race the
    // pre-check cannot.
    if (databaseErrorCode(error) === UNIQUE_VIOLATION) {
      return takenError(userId);
    }

    // Log the failure without its message: a failed query quotes its values, and
    // those include the email address and the password hash.
    console.error('[account] createAccount failed', {
      name: error instanceof Error ? error.name : 'unknown',
      code: databaseErrorCode(error),
    });

    return {
      ok: false,
      error: {
        code: 'database_unavailable',
        message: 'Could not create your account right now. Please try again.',
      },
    };
  }
}
