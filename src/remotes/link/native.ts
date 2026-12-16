import { requireOptionalNativeModule } from 'expo';

/**
 * modules/tvbeam-tls. `open` gives the TV's certificate (DER; empty without TLS); `read` gives the next bytes, empty at
 * the end. Errors carry `code`: ERR_REFUSED, ERR_TIMEOUT, ERR_UNREACHABLE, ERR_TLS, ERR_CERT_CHANGED, ERR_NOT_HOME, ERR_CLOSED.
 * qa/mocks/nativeTls.js is the same thing in Node, for jest.
 */
export interface NativeTls {
  open(id: number, host: string, port: number, tls: boolean, pin: string | null, identity: boolean, timeoutMs: number): Promise<Uint8Array>;
  read(id: number): Promise<Uint8Array>;
  write(id: number, bytes: Uint8Array): Promise<void>;
  /** Once per id, and not after `open` failed. */
  close(id: number): void;
  /** This phone's certificate (DER). Its private key never leaves the Keystore / Keychain. */
  identity(): Promise<Uint8Array>;
  wake(macs: string[], host: string): Promise<void>;
}

/** null in Jest and on the web. */
export const nativeTls = requireOptionalNativeModule<NativeTls>('TVBeamTls');
