/**
 * Pairing with the code shown on the TV (port 6467). The messages and the hash are Google's "Polo" protocol, published in
 * AOSP under Apache-2.0 (google-tv-pairing-protocol); version 2 of the envelope follows other open projects (docs/lanes/L5.md).
 * Never log the code.
 */
import { concat, fromHex } from '../link/bytes';
import type { Wire } from '../link/link';
import { abortable, APP_NAME, OPEN_LIMIT_MS } from '../shared';
import { RemoteError, type PairingUi } from '../types';
import { rsaNumbers } from './certificate';
import { message } from './protobuf';
import { Session } from './session';

export const PAIR_PORT = 6467;
const STEP_LIMIT_MS = 10_000;
const ENCODING = message([1, 3], [2, 6]); // hexadecimal, 6 symbols
const CODE = { length: 6, digitsOnly: false };
const INPUT_ROLE = 1;
const OK = 200;
const BAD_SECRET = 402;
const envelope = (field: number, body: Uint8Array) => message([1, 2], [2, OK], [field, body]);

/** Resolves when the TV has accepted the code. */
export async function pairWithCode(wire: Wire, host: string, ui: PairingUi, signal: AbortSignal): Promise<void> {
  const mine = rsaNumbers(await wire.identity());
  for (let wrong = false; ; wrong = true) {
    if (await oneRound(wire, host, mine, wrong, ui, signal)) return;
  }
}

/** false = the TV refused the code and ended this round: the next one shows a new code. */
async function oneRound(
  wire: Wire,
  host: string,
  mine: ReturnType<typeof rsaNumbers>,
  wrongBefore: boolean,
  ui: PairingUi,
  signal: AbortSignal,
): Promise<boolean> {
  const link = await wire.open({ host, port: PAIR_PORT, tls: { pin: null, identity: true } }, OPEN_LIMIT_MS, signal);
  const session = new Session(link);
  const stop = () => session.close();
  signal.addEventListener('abort', stop);
  try {
    const tv = rsaNumbers(link.certificate!);
    let onLeft = () => {};
    const left = new Promise<never>((_, reject) => (onLeft = () => reject(new RemoteError('denied', 'the TV closed the code'))));
    left.catch(() => {});
    session.start(
      () => {},
      () => onLeft(),
    );
    /** Sends, and gives the status of the answer. */
    const step = async (body: Uint8Array, expect: number): Promise<number> => {
      const answer = session.inbox.next(() => true, STEP_LIMIT_MS);
      await session.send(body);
      const m = await abortable(answer, signal);
      if (!m) throw new RemoteError(session.ended ? 'denied' : 'timeout');
      if (m.int(2) === OK && !m.has(expect)) throw new RemoteError('unknown', 'unexpected answer');
      return m.int(2);
    };
    const must = (status: number) => {
      if (status !== OK) throw new RemoteError('denied', `status ${status}`);
    };
    must(await step(envelope(10, message([1, 'atvremote'], [2, APP_NAME])), 11));
    must(await step(envelope(20, message([1, ENCODING], [3, INPUT_ROLE])), 20));
    must(await step(envelope(30, message([1, ENCODING], [2, INPUT_ROLE])), 31));

    for (let wrong = wrongBefore; ; wrong = true) {
      // The TV shows the code now; it can also take it away (the user pressed Back on it).
      const code = await abortable(Promise.race([ui.askCode(wrong, CODE), left]), signal).catch((e: unknown) => {
        throw e instanceof RemoteError ? e : new RemoteError('cancelled');
      });
      const bytes = fromHex(code.replace(/\s/g, ''));
      if (bytes?.length !== 3) continue;
      const hash = await wire.sha256(concat(mine.n, mine.e, tv.n, tv.e, bytes.subarray(1)));
      // Its first two characters check the rest: a typing mistake is found here, and the TV keeps its code.
      if (hash[0] !== bytes[0]) continue;
      const status = await step(envelope(40, message([1, hash])), 41);
      if (status === BAD_SECRET) return false;
      must(status);
      return true;
    }
  } finally {
    signal.removeEventListener('abort', stop);
    session.close();
  }
}
