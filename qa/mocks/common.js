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
            sockets.add(s);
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
    cut() {
      for (const s of sockets) s.destroy();
    },
  };
}

module.exports = { slowQueue, power };
