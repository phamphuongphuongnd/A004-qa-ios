import { fromUtf8 } from '../link/bytes';
import type { RemoteHttp } from '../shared';
import { RemoteError } from '../types';

const PORT = 8060;
const ASK_MS = 3000;

/** GET / POST to one Roku. Throws only 'unreachable' or 'cancelled', never with the address in it: that carries typed text. */
export type Ecp = (method: 'GET' | 'POST', path: string, signal?: AbortSignal) => Promise<{ status: number; text: string }>;

export const ecp =
  (http: RemoteHttp, ip: string): Ecp =>
  async (method, path, signal) => {
    try {
      const r = await http({ method, url: `http://${ip}:${PORT}/${path}`, ...(method === 'POST' ? { body: '' } : {}), timeoutMs: ASK_MS, signal });
      return { status: r.status, text: fromUtf8(r.body) };
    } catch {
      throw new RemoteError(signal?.aborted ? 'cancelled' : 'unreachable');
    }
  };

/** What it says about itself; null = this is no Roku. */
export async function readInfo(ask: Ecp, signal?: AbortSignal): Promise<string | null> {
  const r = await ask('GET', 'query/device-info', signal);
  return r.status === 200 && r.text.includes('<device-info') ? r.text : null;
}
