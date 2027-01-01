import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { expect, test } from 'vitest';
import { encrypt } from '../vendor/encryption';
import { fixture } from './examples';

test('local probe reports only public replay metadata and never writes', async () => {
  const password = randomUUID();
  const secret = randomUUID();
  const row = async (n: number, payload: unknown) => ({
    serverSeq: n, receivedAt: Date.now(),
    op: {
      id: randomUUID(), timestamp: Date.now(), clientId: 'lab', vectorClock: { lab: n },
      schemaVersion: 4, isPayloadEncrypted: true, payload: await encrypt(JSON.stringify(payload), password),
      ...(n === 1
        ? { opType: 'SYNC_IMPORT', entityType: 'ALL', actionType: '[SP_ALL] Load(import) all data' }
        : { opType: 'UPD', entityType: 'TASK', entityId: 't', actionType: '[Task Shared] updateTask' }),
    },
  });
  const ops = [await row(1, fixture()), await row(2, { actionPayload: { task: secret }, [secret]: secret, entityChanges: [] })];
  const methods: string[] = [];
  const server = createServer((req, res) => {
    methods.push(req.method!);
    res.end(JSON.stringify({ latestSeq: ops.length, hasMore: false, ops }));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw Error();
    const url = `http://127.0.0.1:${address.port}`;
    async function run(script: string, status: number) {
      const child = spawn(process.execPath, [script], { env: {
        SP_SYNC_URL: url, SP_SYNC_TOKEN: secret,
        SP_ENCRYPTION_PASSWORD: password, SP_MODE: 'read-write', SP_ALLOW_DESTRUCTIVE_OPERATIONS: 'true',
      } });
      let output = '', diagnostics = '';
      child.stdout.on('data', chunk => output += chunk);
      child.stderr.on('data', chunk => diagnostics += chunk);
      expect((await once(child, 'close'))[0]).toBe(status);
      expect(output).not.toContain(secret);
      expect(diagnostics).not.toContain(secret);
      // Early Node 24 emits a SQLite warning on stderr, outside the JSON protocol.
      if (diagnostics) expect(diagnostics).toMatch(/^\(node:\d+\) ExperimentalWarning: SQLite is an experimental feature and might change at any time\n\(Use `node --trace-warnings \.\.\.` to show where the warning was created\)\n$/);
      return output;
    }
    await run('scripts/build-delta.mjs', 0);
    const probe = 'dist/delta-probe.mjs';
    expect(JSON.parse(await run(probe, 3))).toEqual({
      code: 'DELTA', action: '[Task Shared] updateTask', entity: 'TASK', opType: 'UPD',
      schemaVersion: 4, stage: 'apply', site: expect.stringMatching(/^state\.ts:\d+$/),
      reason: 'invalid_type', path: ['actionPayload', 'task'],
    });
    ops[1] = await row(2, { actionPayload: {
      sectionKey: 'misc', sectionCfg: { taskNotesTpl: secret, [secret]: true },
    }, entityChanges: [] });
    Object.assign(ops[1].op, {
      schemaVersion: 1, actionType: '[Global Config] Update Global Config Section',
      entityType: 'GLOBAL_CONFIG', entityId: 'misc',
    });
    expect(JSON.parse(await run(probe, 3))).toEqual({
      code: 'DELTA', action: '[Global Config] Update Global Config Section', entity: 'GLOBAL_CONFIG',
      opType: 'UPD', schemaVersion: 1, stage: 'migration', section: 'misc',
      site: expect.stringMatching(/^client\.ts:\d+$/), reason: 'constraint',
    });
    for (const [sectionKey, section] of [['localization', 'localization'], [secret, 'UNKNOWN']]) {
      ops[1] = await row(2, { actionPayload: { sectionKey, sectionCfg: { lng: secret } }, entityChanges: [] });
      Object.assign(ops[1].op, {
        actionType: '[Global Config] Update Global Config Section', entityType: 'GLOBAL_CONFIG', entityId: sectionKey,
      });
      expect(JSON.parse(await run(probe, 3))).toEqual({
        code: 'DELTA', action: '[Global Config] Update Global Config Section', entity: 'GLOBAL_CONFIG',
        opType: 'UPD', schemaVersion: 4, stage: 'apply', section,
        site: expect.stringMatching(/^settings\.ts:\d+$/), reason: 'invalid_union', path: ['actionPayload', 'sectionKey'],
      });
    }
    ops.pop();
    expect(JSON.parse(await run(probe, 0))).toEqual({ code: 'OK' });
    expect(methods).toEqual(Array(5).fill('GET'));
  } finally {
    server.close();
  }
}, 20000);
