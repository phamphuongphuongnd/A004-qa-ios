/** Parts of the app that may be missing or broken on one phone: the rest goes on without them. */
const failed = new Map<string, unknown>();

/** Names of the parts that could not start ("cast", "server", "remotes"…). */
export const brokenParts = (): string[] => [...failed.keys()];

export function reportBroken(name: string, error: unknown): void {
  if (!failed.has(name)) console.warn(`[start] ${name}:`, error instanceof Error ? error.message : error);
  failed.set(name, error);
}

/** Runs `make`; when it throws, says so once in the log and gives `spare`. */
export function attempt<T>(name: string, make: () => T, spare: T): T {
  try {
    return make();
  } catch (e) {
    reportBroken(name, e);
    return spare;
  }
}

/** Made the first time it is asked for, so nothing of it loads before the first screen. */
export function lazy<T>(name: string, make: () => T, spare: T): () => T {
  let made: { value: T } | undefined;
  return () => (made ??= { value: attempt(name, make, spare) }).value;
}
