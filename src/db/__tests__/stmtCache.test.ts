import { cachingClient, type ExecResult, type Statement } from '../stmtCache';

function fakeClient() {
  const log: string[] = [];
  let n = 0;
  const client = {
    prepareSync(source: string): Statement {
      const id = ++n;
      log.push(`prepare ${source}`);
      const result = (): ExecResult => ({
        changes: 1,
        lastInsertRowId: id,
        getAllSync: () => [{ id }],
        getFirstSync: () => ({ id }),
        resetSync: () => log.push(`reset ${id}`),
      });
      return { executeSync: result, executeForRawResultSync: result, finalizeSync: () => log.push(`finalize ${id}`) };
    },
  };
  return { client, log };
}

it('prepares each SQL text once and reuses it', () => {
  const { client, log } = fakeClient();
  const c = cachingClient(client);
  c.prepareSync('select 1').executeSync([]).getAllSync();
  c.prepareSync('select 1').executeSync([]).getAllSync();
  c.prepareSync('select 2').executeSync([]);
  expect(log.filter((l) => l.startsWith('prepare'))).toEqual(['prepare select 1', 'prepare select 2']);
  expect(c.size()).toBe(2);
});

it('resets a statement after its first row is taken; Drizzle finalize is a no-op', () => {
  const { client, log } = fakeClient();
  const c = cachingClient(client);
  const s = c.prepareSync('select 1');
  expect(s.executeSync([]).getFirstSync()).toEqual({ id: 1 });
  s.finalizeSync();
  expect(log).toEqual(['prepare select 1', 'reset 1']);
});

it('finalizes the least recently used statement beyond the limit, and everything on clear()', () => {
  const { client, log } = fakeClient();
  const c = cachingClient(client, 2);
  c.prepareSync('a');
  c.prepareSync('b');
  c.prepareSync('a'); // a is now the most recent
  c.prepareSync('c'); // evicts b
  expect(log).toContain('finalize 2');
  expect(c.size()).toBe(2);
  c.clear();
  expect(log.filter((l) => l.startsWith('finalize')).sort()).toEqual(['finalize 1', 'finalize 2', 'finalize 3']);
  expect(c.size()).toBe(0);
});
