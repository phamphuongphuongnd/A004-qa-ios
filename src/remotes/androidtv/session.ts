/** Length-prefixed protobuf messages over one TLS connection; both ports of Android TV Remote v2 speak it. */
import type { Link } from '../link/link';
import { Inbox } from '../shared';
import { Deframer, Fields, framed } from './protobuf';

export class Session {
  readonly inbox = new Inbox<Fields>();
  lastHeard = Date.now();
  ended = false;

  constructor(readonly link: Link) {}

  start(onMessage: (m: Fields) => void, onEnd: () => void): void {
    void this.readAll(onMessage).then((dropped) => {
      if (dropped) onEnd();
    });
  }
  private async readAll(onMessage: (m: Fields) => void): Promise<boolean> {
    const cut = new Deframer();
    try {
      for (;;) {
        const bytes = await this.link.read();
        if (!bytes || this.ended) break;
        this.lastHeard = Date.now();
        for (const raw of cut.push(bytes)) {
          const m = new Fields(raw);
          onMessage(m);
          this.inbox.push(m);
        }
      }
    } catch {
      // Not this protocol: the same as a lost link.
    }
    const dropped = !this.ended;
    this.close();
    return dropped;
  }
  send(message: Uint8Array): Promise<void> {
    return this.link.write(framed(message));
  }
  close(): void {
    this.ended = true;
    this.inbox.end();
    this.link.close();
  }
}
