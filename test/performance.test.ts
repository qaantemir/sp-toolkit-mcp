import { test, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { encrypt } from '../vendor/encryption';
import { connect } from '../src/client';
import { queries } from '../src/queries';
import { group } from './examples';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { readFileSync } from 'node:fs';

async function installed(entry: string, url: string, token: string, password: string, size: number) {
  const start = performance.now();
  const transport = new StdioClientTransport({
    command: process.execPath, args: [entry],
    env: { SP_SYNC_URL: url, SP_SYNC_TOKEN: token, SP_ENCRYPTION_PASSWORD: password,
      NODE_TLS_REJECT_UNAUTHORIZED: '1' },
  });
  const client = new Client({ name: 'bench', version: '1' });
  try {
    await client.connect(transport);
    const cold = performance.now() - start;
    const query = async () => {
      const before = performance.now();
      const result = await client.callTool({ name: 'list_tasks', arguments: { limit: 1 } });
      expect(result.structuredContent).toMatchObject({ data: { total: size } });
      return performance.now() - before;
    };
    const first = await query();
    const warm = await query();
    const status = readFileSync(`/proc/${transport.pid}/status`, 'utf8');
    const rss = Number(/^VmRSS:\s+(\d+)/m.exec(status)?.[1]) / 1024;
    expect(rss).toBeGreaterThan(0);
    console.info('INSTALLED', JSON.stringify({ version: client.getServerVersion()?.version, size, cold, first, warm, rss }));
  } finally {
    await client.close();
  }
}

test.runIf(process.env.RUN_SP_BENCH === '1')(
  'self-hosted encrypted journal sizes',
  async () => {
    const url = 'http://127.0.0.1:19876';
    for (const size of [100, 1000, 10000]) {
      const password = randomUUID();
      const post = async (path: string, data: object, token?: string) => {
        const r = await fetch(url + '/api/' + path, {
          method: 'POST',
          redirect: 'error',
          headers: {
            'Content-Type': 'application/json',
            ...(token && { Authorization: `Bearer ${token}` }),
          },
          body: JSON.stringify(data),
        });
        if (!r.ok) throw Error(`LAB ${r.status}`);
        return r.json();
      };
      const { token } = await post('test/create-user', {
        email: randomUUID() + '@example.org',
        password: randomUUID(),
      });
      const task = group(
        ...Array.from({ length: size }, (_, i) => ({
          id: `t${i}`,
          title: `Synthetic ${i}`,
          projectId: 'p',
          tagIds: [],
          subTaskIds: [],
          timeSpentOnDay: {},
          isDone: false,
        })),
      );
      const state = {
        task,
        project: group({ id: 'p', title: 'Test', taskIds: task.ids, backlogTaskIds: [] }),
        tag: group(),
      };
      const common = { clientId: 'lab', schemaVersion: 4, isPayloadEncrypted: true };
      await post(
        'sync/snapshot',
        {
          ...common,
          reason: 'initial',
          vectorClock: { lab: 1 },
          state: await encrypt(JSON.stringify(state), password),
        },
        token,
      );
      const pull = connect({
        SP_SYNC_URL: url,
        SP_SYNC_TOKEN: token,
        SP_ENCRYPTION_PASSWORD: password,
      });
      const start = performance.now();
      const base = await pull();
      const first = performance.now() - start;
      expect(base.state.task.ids.length).toBe(size);
      await post(
        'sync/ops',
        {
          clientId: 'lab',
          lastKnownServerSeq: base.seq,
          ops: [
            {
              ...common,
              id: randomUUID(),
              timestamp: Date.now(),
              vectorClock: { lab: 2 },
              entityType: 'TASK',
              entityId: 't0',
              actionType: '[Task] Update Task Ui',
              opType: 'UPD',
              payload: await encrypt(
                JSON.stringify({
                  actionPayload: { task: { id: 't0', changes: { _hideSubTasksMode: 2 } } },
                  entityChanges: [],
                }),
                password,
              ),
            },
          ],
        },
        token,
      );
      const step = performance.now();
      const next = await pull(base);
      const delta = performance.now() - step;
      expect(next.state.task.entities.t0._hideSubTasksMode).toBe(2);
      const cold = performance.now();
      const again = await pull();
      const rebuild = performance.now() - cold;
      expect(again.seq).toBe(next.seq);
      if (process.env.SP_BENCH_ENTRIES)
        for (const entry of process.env.SP_BENCH_ENTRIES.split(':'))
          await installed(entry, url, token, password, size);
      const query = queries.list_tasks;
      const args = query.parse({});
      const before = performance.now();
      for (let i = 0; i < 100; i++) query.execute(next, args);
      const avg = (performance.now() - before) / 100;
      console.info({ size, first, delta, rebuild, avg, rssMiB: process.memoryUsage().rss / 2 ** 20 });
    }
  },
  90000,
);
