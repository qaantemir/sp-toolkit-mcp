import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { test, expect, vi } from 'vitest';
import { encrypt } from '../vendor/encryption';
import { connect } from '../src/client';
import '@angular/compiler';
import { reduce } from './oracle.js';

test('rejects unsafe configuration before opening a connection', () => {
  const credentials = { SP_SYNC_TOKEN: randomUUID(), SP_ENCRYPTION_PASSWORD: randomUUID() };
  for (const SP_SYNC_URL of [
    'http://example.org', 'https://user@example.org', 'file:///etc', '',
    'https://example.org?', 'https://example.org#', 'https://ex\nample.org',
    'https://example.org/?secret=hidden', 'http://127.1', 'https://invalid:port',
  ]) {
    expect(() => connect({ ...credentials, SP_SYNC_URL })).toThrow('CONFIG');
  }
  expect(() =>
    connect({ ...credentials, SP_SYNC_URL: 'https://example.org', SP_MODE: 'write' }),
  ).toThrow('CONFIG');
  for (const invalid of [
    { SP_SYNC_TOKEN: 'sp_cap_not-a-jwt' },
    { SP_SYNC_TOKEN: ' sp_cap_not-a-jwt' },
    { SP_SYNC_TOKEN: 'Bearer token' },
    { SP_SYNC_TOKEN: 'header\r\nanother' },
    { SP_SYNC_TOKEN: 'unsafe\0token' },
    { SP_ENCRYPTION_PASSWORD: '  ' },
    { NODE_TLS_REJECT_UNAUTHORIZED: '0' },
    { SP_MODE: 'read-write' },
    { SP_ALLOW_DESTRUCTIVE_OPERATIONS: 'true' },
    { SP_EXCLUSIVE_WRITER: 'true' },
    { SP_MODE: 'read-write', SP_CLIENT_ID: randomUUID(), SP_EXCLUSIVE_WRITER: 'true' },
    { SP_MODE: 'read-write', SP_CLIENT_ID: randomUUID(), SP_ALLOW_DESTRUCTIVE_OPERATIONS:'true', SP_EXCLUSIVE_WRITER:'yes' },
  ]) {
    expect(() =>
      connect({ ...credentials, SP_SYNC_URL: 'https://example.org', ...invalid }),
    ).toThrow('CONFIG');
  }
});

test('strips transport diagnostics and rejects malformed response bytes', async () => {
  const token = randomUUID();
  const read = connect({
    SP_SYNC_URL: 'https://synthetic.invalid',
    SP_SYNC_TOKEN: token,
    SP_ENCRYPTION_PASSWORD: randomUUID(),
  });
  const network = vi.spyOn(globalThis, 'fetch');
  try {
    network.mockRejectedValueOnce(Error(token));
    await expect(read()).rejects.toThrow(/^NETWORK$/);
    network.mockResolvedValueOnce(new Response(new ReadableStream({
      start(controller) { controller.error(Error(token)); },
    })));
    await expect(read()).rejects.toThrow(/^NETWORK$/);
    network.mockResolvedValueOnce(new Response(Uint8Array.of(0x22, 0xff, 0x22)));
    await expect(read()).rejects.toThrow(/^CONTRACT$/);
    network.mockResolvedValueOnce(new Response(token, { status: 403 }));
    await expect(read()).rejects.toThrow(/^AUTH$/);
    expect(network.mock.calls.every(([, options]) => options?.redirect === 'error')).toBe(true);
  } finally {
    network.mockRestore();
  }
});

test('synthetic HTTP contract, atomic replay and fail-closed boundaries', async () => {
  const password = randomUUID();
  const token = randomUUID();
  const group = (id: string, extra = {}) => ({
    ids: [id],
    entities: { [id]: { id, title: id, ...extra } },
  });
  const state = {
    task: group('t', { projectId: 'p', tagIds: ['g'] }),
    project: group('p'),
    tag: group('g'),
  };
  const rows = await Promise.all(
    [
      state,
      {
        actionPayload: { task: { id: 't', changes: { _hideSubTasksMode: 2 } } },
        entityChanges: [],
      },
    ].map(async (data, i) => ({
      serverSeq: i + 1,
      receivedAt: Date.now(),
      op: {
        id: randomUUID(),
        clientId: 'lab',
        timestamp: Date.now(),
        schemaVersion: 4,
        vectorClock: { lab: i + 1 },
        isPayloadEncrypted: true,
        payload: await encrypt(JSON.stringify(data), password),
        ...(i
          ? {
              opType: 'UPD',
              entityType: 'TASK',
              entityId: 't',
              actionType: '[Task] Update Task Ui',
            }
          : {
              opType: 'SYNC_IMPORT',
              entityType: 'ALL',
              actionType: '[SP_ALL] Load(import) all data',
            }),
      },
    })),
  );
  let latestSeq = 1;
  let snapshotVectorClock: Record<string, number> | undefined;
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    if (req.headers.authorization !== `Bearer ${token}`) return res.writeHead(401).end();
    const since = Number(new URL(req.url!, 'http://localhost').searchParams.get('sinceSeq'));
    res.end(
      JSON.stringify({
        latestSeq,
        snapshotVectorClock,
        hasMore: (rows[since]?.serverSeq ?? latestSeq) < latestSeq,
        ops: rows.slice(since, Math.min(latestSeq, since + 1)),
      }),
    );
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw Error();
    const env = {
      SP_SYNC_URL: `http://127.0.0.1:${address.port}`,
      SP_SYNC_TOKEN: token,
      SP_ENCRYPTION_PASSWORD: password,
    };
    const pull = connect(env);
    const base = await pull();
    await expect(connect({ ...env, SP_SYNC_TOKEN: randomUUID() })(base)).rejects.toThrow('CONFIG');
    expect(base.state).toEqual(state);
    latestSeq = 2;
    const next = await pull(base);
    expect(next.state.task.entities.t._hideSubTasksMode).toBe(2);
    expect(next.state.task).toEqual(
      reduce(state.task, {
        task: { id: 't', changes: { _hideSubTasksMode: 2 } },
        clearedFields: undefined,
      }),
    );
    expect(await pull()).toEqual(next);
    expect(await pull(next)).toEqual(next);
    await expect(connect({ ...env, SP_SYNC_TOKEN: 'invalid' })()).rejects.toThrow('AUTH');
    await expect(connect({ ...env, SP_ENCRYPTION_PASSWORD: randomUUID() })()).rejects.toThrow(
      'DECRYPT',
    );
    const row = rows[1];
    const original = structuredClone(row.op);
    const snapshotOp = structuredClone(rows[0].op);
    rows[0].op.payload = await encrypt(JSON.stringify({
      ...state, globalConfig: {misc:{}, sync:{syncProvider:null, isEnabled:false}},
    }), password);
    Object.assign(row.op, {
      actionType:'[Global Config] Update Global Config Section', entityType:'GLOBAL_CONFIG', entityId:'sync',
      payload:await encrypt(JSON.stringify({
        actionPayload:{sectionKey:'sync',sectionCfg:{isEnabled:true,syncProvider:'SuperSync',isCompressionEnabled:true}},
        entityChanges:[],
      }), password),
    });
    latestSeq = 1;
    const beforeSync = await pull();
    latestSeq = 2;
    const afterSync = await pull(beforeSync);
    expect(afterSync.seq).toBe(2);
    expect(afterSync.state.globalConfig?.sync).toMatchObject({syncProvider:null,isEnabled:false,isCompressionEnabled:true});
    expect(afterSync.state.task).toEqual(state.task);
    expect(await pull()).toEqual(afterSync);
    row.op = structuredClone(original);
    rows[0].op.payload = await encrypt(
      JSON.stringify({
        ...state,
        globalConfig: {
          misc: { isTurnOffMarkdown: true, taskNotesTpl: 'old' },
          tasks: { notesTemplate: 'kept' },
          idle: {},
        },
      }),
      password,
    );
    for (const version of [1, 2, 3]) {
      rows[0].op.schemaVersion = row.op.schemaVersion = version;
      const migrated = await pull();
      expect(migrated.state.task).toEqual(next.state.task);
      if (version < 3)
        expect(migrated.state.globalConfig?.idle).toEqual({ isSuppressIdleDuringFocusMode: false });
      if (version === 1)
        expect(migrated.state.globalConfig?.tasks).toEqual({
          notesTemplate: 'kept',
          isMarkdownFormattingInNotesEnabled: false,
        });
    }
    row.op.actionType = '[Task Shared] deleteProject';
    await expect(pull()).rejects.toThrow('SCHEMA');
    latestSeq = 1;
    rows[0].op.schemaVersion = 1;
    const legacy = await pull();
    latestSeq = 2;
    const configDelta = async (sectionCfg: object, sectionKey = 'misc', entityChanges: object[] = []) => {
      Object.assign(row.op, {
        actionType: '[Global Config] Update Global Config Section',
        entityType: 'GLOBAL_CONFIG',
        entityId: 'misc',
        entityIds: ['misc'],
        schemaVersion: 1,
        payload: await encrypt(
          JSON.stringify({ actionPayload: { sectionKey, sectionCfg }, entityChanges }),
          password,
        ),
      });
    };
    await configDelta({ taskNotesTpl: 'new', isTurnOffMarkdown: false });
    const tasksOnly = await pull(legacy);
    expect(tasksOnly.state.globalConfig?.tasks).toEqual({
      notesTemplate: 'new',
      isMarkdownFormattingInNotesEnabled: true,
    });
    row.op.payload = await encrypt(
      JSON.stringify({
        sectionKey: 'misc',
        sectionCfg: { taskNotesTpl: 'new', isTurnOffMarkdown: false },
      }),
      password,
    );
    expect(await pull(legacy)).toEqual(tasksOnly);
    row.op.payload = await encrypt(JSON.stringify({ taskNotesTpl: 'ambiguous' }), password);
    await expect(pull(legacy)).rejects.toThrow('DELTA');
    await configDelta({
      isMinimizeToTray: false,
      isConfirmBeforeTaskDelete: true,
      isAutMarkParentAsDone: true,
      startOfNextDay: 4,
    });
    const split = await pull(legacy);
    expect(split.seq).toBe(2);
    expect(split.clock).toEqual({ lab: 2 });
    expect([...split.seen]).toEqual(rows.map(({ op }) => op.id));
    expect(split.state.globalConfig).toEqual({
      misc: { isMinimizeToTray: false, startOfNextDay: 4, startOfNextDayTime: '04:00' },
      tasks: {
        notesTemplate: 'kept',
        isMarkdownFormattingInNotesEnabled: false,
        isConfirmBeforeDelete: true,
        isAutoMarkParentAsDone: true,
      },
      idle: { isSuppressIdleDuringFocusMode: false },
    });
    expect(await pull()).toEqual(split);
    await configDelta({ startOfNextDayTime: '06:20', startOfNextDay: 3, taskNotesTpl: 'label' });
    expect((await pull(legacy)).state.globalConfig?.misc?.startOfNextDay).toBe(6);
    await expect(pull(base)).rejects.toThrow('MISSING_SLICE');
    for (const cfg of [
      { isTurnOffMarkdown: 'bad' },
      { taskNotesTpl: 'test', unknown: true },
      { taskNotesTpl: 'test', startOfNextDay: 24 },
    ]) {
      await configDelta(cfg);
      await expect(pull(legacy)).rejects.toThrow('DELTA');
    }
    await configDelta({ taskNotesTpl: 'test' }, 'sync');
    await expect(pull(legacy)).rejects.toThrow('DELTA');
    await configDelta({ taskNotesTpl: 'test' }, 'misc', [{}]);
    await expect(pull(legacy)).rejects.toThrow('DELTA');
    await configDelta({ taskNotesTpl: 'test' });
    Object.assign(row.op, { entityIds: ['misc', 'tasks'] });
    await expect(pull(legacy)).rejects.toThrow('SCHEMA');
    expect(legacy.seq).toBe(1);
    expect(legacy.state.globalConfig?.misc).toEqual({});
    expect(legacy.state.globalConfig?.tasks).toMatchObject({ notesTemplate: 'kept' });
    row.op = structuredClone(original);
    rows[0].op = snapshotOp;
    for (const [change, code] of [
      [{ payload: 'invalid' }, 'DECRYPT'],
      [{ entityId: 'another' }, 'REFERENCE'],
      [{ isPayloadEncrypted: false }, 'E2EE'],
      [{ vectorClock: { lab: 1 } }, 'CLOCK'],
      [{ id: rows[0].op.id }, 'ORDER'],
    ] as const) {
      Object.assign(row.op, change);
      await expect(pull(base)).rejects.toThrow(code);
      row.op = structuredClone(original);
    }
    row.op.actionType = 'unknown';
    await expect(pull(base)).rejects.toThrow('UNSUPPORTED');
    row.op.schemaVersion++;
    await expect(pull(base)).rejects.toThrow('SCHEMA');
    row.serverSeq++;
    await expect(pull(base)).rejects.toThrow('ORDER');
    const text = async (changes: object) =>
      encrypt(
        JSON.stringify({ actionPayload: { task: { id: 't', changes } }, entityChanges: [] }),
        password,
      );
    for (const [clientId, changes] of [
      ['one', { title: 'first' }],
      ['two', { notes: 'second' }],
    ] as const) {
      rows.push({
        serverSeq: rows.length + 1,
        receivedAt: Date.now(),
        op: {
          ...original,
          id: randomUUID(),
          actionType: '[Task Shared] updateTask',
          clientId,
          vectorClock: { lab: 2, [clientId]: 1 },
          payload: await text(changes),
        },
      });
    }
    latestSeq = 4;
    const merged = await pull(next);
    expect(merged.clock).toEqual({ lab: 2, one: 1, two: 1 });
    expect(merged.state.task.entities.t).toMatchObject({ title: 'first', notes: 'second' });
    rows[3].op.payload = await text({ title: 'concurrent' });
    await expect(pull(next)).rejects.toThrow('CLOCK');
    rows[3].op.payload = await text({ notes: 'second' });
    rows[3].op.vectorClock.lab = 1;
    await expect(pull(next)).rejects.toThrow('CLOCK');
    Object.assign(rows[3].op, {
      entityType: 'MENU_TREE',
      entityId: 'projectTree',
      actionType: '[MenuTree] Update Project Tree',
      payload: await encrypt(
        JSON.stringify({ actionPayload: { tree: [] }, entityChanges: [] }),
        password,
      ),
    });
    // Independent menu author saw the snapshot but not the task edits. The fixture
    // lacks a menu slice, so the domain guard rather than the clock must refuse.
    await expect(pull(next)).rejects.toThrow('REFERENCE');
    rows[3].op.vectorClock.lab = 0;
    await expect(pull(next)).rejects.toThrow('CLOCK');
    rows[3].op.vectorClock.lab = 2;
    Object.assign(next.state, { menuTree: { projectTree: [], tagTree: [] } });
    const tree = await pull(next);
    const concurrentClock = { lab: 2, one: 2 };
    rows.push({
      serverSeq: 5,
      receivedAt: Date.now(),
      op: { ...original, id: randomUUID(), clientId: 'one', vectorClock: concurrentClock },
    });
    latestSeq = 5;
    expect((await pull(tree)).clock).toEqual({ lab: 2, one: 2, two: 1 });
    Object.assign(rows[4].op, { clientId: 'three', vectorClock: { lab: 2, three: 1 } });
    await expect(pull(tree)).rejects.toThrow('CLOCK');
    rows[0].serverSeq = latestSeq = 8;
    await expect(pull()).rejects.toThrow('GAP');
    snapshotVectorClock = { lab: 1, prior: 7 };
    rows[0].op.opType = 'REPAIR';
    await expect(pull()).rejects.toThrow('GAP');
    Object.assign(rows[0].op, { repairBaseServerSeq: 7 });
    const repaired = await pull();
    expect(repaired.seq).toBe(8);
    expect(repaired.clock).toEqual({ lab: 1, prior: 7 });
    expect(repaired.state).toEqual(state);
    rows[0].op.opType = 'UPD';
    await expect(pull()).rejects.toThrow('ORDER');
    expect(base.state).toEqual(state);
    expect(requests.every((r) => /^GET \/api\/sync\/ops\?sinceSeq=\d+&limit=500$/.test(r))).toBe(
      true,
    );
  } finally {
    server.close();
  }
}, 30000);
