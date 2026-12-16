/**
 * Remote devices (CONTEXT.md, product.md §3.11): five makers behind one contract; separate from Targets.
 * Owner: coordinator — lanes implement it, ask before changing.
 */
export type RemoteBrand = 'samsung' | 'lg' | 'androidtv' | 'roku' | 'firetv';

export const REMOTE_KEYS = [
  'power', 'up', 'down', 'left', 'right', 'ok', 'back', 'home', 'menu',
  'volumeUp', 'volumeDown', 'mute', 'channelUp', 'channelDown',
  'rewind', 'playPause', 'fastForward',
  'num0', 'num1', 'num2', 'num3', 'num4', 'num5', 'num6', 'num7', 'num8', 'num9',
] as const;
export type RemoteKey = (typeof REMOTE_KEYS)[number];

export interface RemoteDevice {
  /** Stable across searches. */
  id: string;
  brand: RemoteBrand;
  name: string;
  model?: string;
  ip: string;
  port?: number;
}

export interface RemoteFeatures {
  /** Keys this TV has; the others are hidden, never shown dead. */
  keys: ReadonlySet<RemoteKey>;
  /**
   * `confirmed` = the TV says whether a text box took the text; `blind` = we can only send it (don't claim it arrived).
   */
  text: 'confirmed' | 'blind' | 'none';
  /** `list` = the TV tells its apps; `popular` = only the fixed list; `none` = hide "Apps". */
  apps: 'list' | 'popular' | 'none';
}

export interface RemoteApp {
  id: string;
  name: string;
}

export type SendTextResult = 'sent' | 'noTextBox' | 'unknown';

export interface RemoteConnection {
  readonly device: RemoteDevice;
  readonly features: RemoteFeatures;
  /** `false` = the link dropped; the screen shows "Can't reach …". */
  subscribe(listener: (connected: boolean) => void): () => void;
  /** One press. Holding a key = the screen calls it again on a timer. */
  press(key: RemoteKey): Promise<void>;
  sendText(text: string): Promise<SendTextResult>;
  deleteChar(): Promise<void>;
  enter(): Promise<void>;
  listApps(): Promise<RemoteApp[]>;
  /** false = the TV refused or does not have it. */
  openApp(app: RemoteApp): Promise<boolean>;
  close(): void;
}

/** What the pairing screen (S-24) must show while `pair` runs. */
export interface PairingUi {
  /** Samsung / LG: "Look at your TV and choose Allow." */
  onPrompt(): void;
  /** Android TV (6 letters and digits), Fire TV (digits): resolves with the code typed, or rejects when the user leaves. `wrong` = ask again. */
  askCode(wrong: boolean, code: { length: number; digitsOnly: boolean }): Promise<string>;
}

export type RemoteErrorCode = 'denied' | 'timeout' | 'unreachable' | 'blocked' | 'notPaired' | 'cancelled' | 'unknown';
export class RemoteError extends Error {
  constructor(
    readonly code: RemoteErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'RemoteError';
  }
}

export interface RemoteProvider {
  readonly brand: RemoteBrand;
  discover(onFound: (device: RemoteDevice) => void, signal: AbortSignal): Promise<void>;
  probe(ip: string, signal: AbortSignal): Promise<RemoteDevice | null>;
  /** Returns the secret to keep in secure storage. Never log it. */
  pair(device: RemoteDevice, ui: PairingUi, signal: AbortSignal): Promise<string>;
  connect(device: RemoteDevice, secret: string, signal: AbortSignal): Promise<RemoteConnection>;
}
