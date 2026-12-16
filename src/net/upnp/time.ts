/** UPnP times: `H+:MM:SS[.F+]` or `.F0/F1`; TVs also send `MM:SS`, '' and `NOT_IMPLEMENTED`. */
export function parseUpnpTime(s: string | undefined): number | undefined {
  const m = /^\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:\.(\d+)(?:\/(\d+))?)?\s*$/.exec(s ?? '');
  if (!m) return undefined;
  const fraction = m[4] ? (m[5] ? Number(m[4]) / (Number(m[5]) || 1) : Number(`0.${m[4]}`)) : 0;
  return Math.round(((Number(m[1] ?? 0) * 60 + Number(m[2])) * 60 + Number(m[3]) + fraction) * 1000);
}

const two = (n: number) => String(n).padStart(2, '0');

/** Seek target: whole seconds, the form every renderer tried so far accepts. */
export function formatUpnpTime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}
/** `res@duration`. */
export function formatResDuration(ms: number): string {
  return `${formatUpnpTime(ms)}.${String(Math.floor(Math.max(0, ms)) % 1000).padStart(3, '0')}`;
}
