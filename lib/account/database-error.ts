/** Postgres unique-violation. */
export const UNIQUE_VIOLATION = '23505';

/** Postgres' own error code. Drizzle wraps the driver's error, so it may sit one level down. */
export function databaseErrorCode(error: unknown): string | null {
  for (let current = error; current instanceof Error; current = current.cause) {
    if ('code' in current && typeof current.code === 'string') return current.code;
  }
  return null;
}
