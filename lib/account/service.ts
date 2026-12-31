import 'server-only';

import { eq } from 'drizzle-orm';
import { getDb, schema } from '@/lib/db/client';
import { normalizeUserId } from './validation';

/**
 * Is this user ID free? Advisory only — the unique index is what actually
 * guarantees it, since another change can land between this check and the write.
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
