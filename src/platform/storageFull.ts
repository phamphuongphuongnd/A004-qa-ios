/**
 * A write that failed because the phone has no space left (Q3c-01): SQLite says "database or disk is full"
 * (SQLITE_FULL), Android "ENOSPC" / "No space left on device". Drizzle wraps the error of expo-sqlite in `cause`.
 */
const FULL = /SQLITE_FULL|database or disk is full|ENOSPC|No space left on device|disk is full/i;

export function isStorageFull(error: unknown): boolean {
  let e: unknown = error;
  for (let depth = 0; e && depth < 6; depth++) {
    if (typeof e === 'string') return FULL.test(e);
    if (typeof e !== 'object') return false;
    const { message, code, cause } = e as { message?: unknown; code?: unknown; cause?: unknown };
    if ((typeof message === 'string' && FULL.test(message)) || (typeof code === 'string' && FULL.test(code))) return true;
    e = cause;
  }
  return false;
}
