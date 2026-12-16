/** Runs jobs one after another with `slowMs()` before each: a TV that takes its time with every key. */
function slowQueue(slowMs) {
  let last = Promise.resolve();
  return (job) => {
    last = last.then(async () => {
      const ms = slowMs();
      if (ms) await new Promise((r) => setTimeout(r, ms));
      job();
    });
  };
}

/** Starts / stops several listeners together and remembers their sockets, so a TV can "lose power". */
function power(makeServers, host) {
  let running = {};
  const sockets = new Set();
  return {
    async on(ports) {
      running = makeServers();
      const used = {};
      for (const [name, server] of Object.entries(running)) {
        for (const event of ['connection', 'secureConnection']) {
          server.on(event, (s) => {
            // On a real network: for the phone under test only (qa/l5/device.mjs).
            const only = process.env.MOCK_ONLY_FROM;
            if (only && s.remoteAddress !== only) return void s.destroy();
            sockets.add(s);
            // Small messages one after another: Linux would hold the second one back for some 40 ms.
            s.setNoDelay?.(true);
            s.on('close', () => sockets.delete(s));
            s.on('error', () => {});
          });
        }
        server.on('tlsClientError', () => {});
        await new Promise((resolve, reject) => {
          server.once('error', reject);
          server.listen(ports[name] ?? 0, host, resolve);
        });
        used[name] = server.address().port;
      }
      return used;
    },
    async off() {
      const closing = Object.values(running).map((s) => new Promise((r) => s.close(r)));
      for (const s of sockets) s.destroy();
      await Promise.all(closing);
      running = {};
    },
    open: () => sockets.size,
    /** One of the ports alone: really closed, so a phone on the network is refused there. */
    close: (name) => void running[name]?.close(),
    async reopen(name, port) {
      const server = running[name];
      if (server && !server.listening) await new Promise((resolve) => server.listen(port, host, resolve));
    },
    cut() {
      for (const s of sockets) s.destroy();
    },
  };
}

/** Resolves once every phone has read all that was sent to it so far: the answer to a ping comes after it. */
const heard = (sockets) =>
  Promise.all(
    [...sockets].filter((ws) => ws.readyState === 1).map(
      (ws) =>
        new Promise((resolve) => {
          ws.once('pong', resolve);
          ws.once('close', resolve);
          ws.ping();
        }),
    ),
  );

module.exports = { slowQueue, power, heard };
