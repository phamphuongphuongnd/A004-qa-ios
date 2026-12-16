import { getRandomBytes } from 'expo-crypto';
import { createFileServer } from './fileServer';
import { nativeServer } from './native';
import type { FileServer } from './types';

export { NoWifiError } from './fileServer';

let server: FileServer | null = null;

/** The app's one LAN server. A function, so nothing native loads before casting starts. */
export function fileServer(): FileServer {
  server ??= createFileServer(nativeServer(), getRandomBytes);
  return server;
}
