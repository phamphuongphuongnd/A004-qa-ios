/**
 * iPhone: a share opens the app with `tvbeam://dataUrl=…`, which is no page of the app. The share itself is taken by
 * src/startup/shares.ts; here it only must not end on "This page isn't here".
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  if (!path.includes('dataUrl=')) return path;
  return initial ? '/' : null;
}
