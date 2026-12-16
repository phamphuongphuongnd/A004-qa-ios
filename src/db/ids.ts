import { randomUUID } from 'expo-crypto';

/**
 * New row id (UUID v4). The runtime's own
 * `crypto.randomUUID` when it has one (Node in Jest), else expo-crypto (Hermes).
 */
export function newId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return typeof c?.randomUUID === 'function' ? c.randomUUID() : randomUUID();
}
