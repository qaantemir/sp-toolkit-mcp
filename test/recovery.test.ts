import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { connect } from '../src/client';
import { diagnose } from '../src/cli';
import { flowResults } from './response-contract';
import { commands, execute } from '../src/commands';
import { runFlow } from '../src/flows';
import { outbox } from '../src/outbox';
import { apply, snapshot as schema, type State } from '../src/state';
import { encrypt } from '../vendor/encryption';
import { SuperSyncOperationSchema, type SuperSyncServerOperation } from '../vendor/supersync-http-contract';
import { extendedExamples, fixture } from './examples';

// Model the pinned server's cold fast-forward and retained prefix for a causal REPAIR.
async function journal(cleanup: (fn: () => void) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'recovery-'));
  const token = randomUUID();
  const password = randomUUID();
  const rows: SuperSyncServerOperation[] = [];
  const posts: string[] = [];
  const fault = { offline: false, duplicate: false, loseReply: false, pruned: false, menuAfter:0, rejection:'', loseRead:false,
    beforeAck: undefined as (() => void) | undefined };
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) return res.writeHead(401).end();
    const url = new URL(req.url!, 'http://localhost');
    if (url.pathname !== '/api/sync/ops') return res.writeHead(404).end();
    if (fault.offline) return res.writeHead(503).end();
    if (req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      posts.push(body);
      const op = SuperSyncOperationSchema.parse(JSON.parse(body).ops[0]);
      if (fault.loseRead) fault.offline=true;
      if (fault.duplicate || fault.rejection)
        return res.end(JSON.stringify({
          latestSeq: rows.length,
          results: [{ opId: op.id, accepted: false, errorCode: fault.rejection || 'DUPLICATE_OPERATION' }],
        }));
      const serverSeq = rows.length + 1;
      rows.push({ op, receivedAt: Date.now(), serverSeq });
      fault.beforeAck?.();
      if (fault.menuAfter===posts.length) {
        rows.push({serverSeq:serverSeq+1,receivedAt:Date.now(),op:{
          id:randomUUID(),clientId:'menu',timestamp:Date.now(),schemaVersion:4,
          actionType:'[MenuTree] Update Project Tree',entityType:'MENU_TREE',opType:'UPD',
          entityId:'projectTree',entityIds:['projectTree'],isPayloadEncrypted:true,
          vectorClock:{...op.vectorClock,menu:1},
          payload:await encrypt(JSON.stringify({actionPayload:{tree:[{id:'INBOX_PROJECT',k:'p'}]},entityChanges:[]}),password),
        }});
      }
      if (fault.loseReply) {
        fault.offline = true;
        return res.destroy();
      }
      return res.end(JSON.stringify({
        latestSeq: rows.length,
        results: [{ opId: op.id, accepted: true, serverSeq }],
      }));
    }
    const since = Number(url.searchParams.get('sinceSeq'));
    const limit = Number(url.searchParams.get('limit'));
    const root = rows.findLast((r) => r.op.entityType === 'ALL')!;
    const skip = !since || fault.pruned || root.op.opType !== 'REPAIR';
    const offset = skip ? Math.max(since, root.serverSeq - 1) : since;
    res.end(JSON.stringify({
      ops: rows.slice(offset, offset + limit),
      latestSeq: rows.length,
      hasMore: offset + limit < rows.length,
      snapshotVectorClock: skip && since < root.serverSeq ? root.op.vectorClock : undefined,
    }));
  }).listen(0, '127.0.0.1');
  cleanup(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error();
  const env = {
    SP_STATE_DIR: dir,
    SP_SYNC_URL: `http://127.0.0.1:${address.port}`,
    SP_SYNC_TOKEN: token,
    SP_ENCRYPTION_PASSWORD: password,
    SP_CLIENT_ID: randomUUID(),
    SP_MODE: 'read-write',
    SP_ALLOW_DESTRUCTIVE_OPERATIONS: 'true',
  };
  async function snapshot(state: State) {
    const serverSeq = rows.length + 1;
    const op = {
      id: randomUUID(),
      clientId: 'lab',
      timestamp: Date.now(),
      actionType: '[SP_ALL] Load(import) all data',
      entityType: 'ALL',
      opType: serverSeq === 1 ? 'SYNC_IMPORT' : 'REPAIR',
      repairBaseServerSeq: serverSeq === 1 ? undefined : serverSeq - 1,
      schemaVersion: 4,
      vectorClock: { ...rows.at(-1)?.op.vectorClock, lab: serverSeq },
      isPayloadEncrypted: true,
      payload: await encrypt(JSON.stringify(state), password),
    };
    rows.push({ serverSeq, receivedAt: Date.now(), op });
    return op;
  }
  await snapshot(schema.parse(fixture()));
  const box = outbox(env, `${env.SP_SYNC_URL}/api/sync/ops`);
  return { env, box, posts, rows, fault, snapshot };
}

test('loss of cache storage after POST does not undo a verified receipt', async ({ onTestFinished }) => {
  const { env, fault, posts, box } = await journal(onTestFinished);
  const dir = mkdtempSync(join(env.SP_STATE_DIR, 'cache-'));
  const writer = connect({ ...env, SP_CHECKPOINT_DIR: dir });
  const base = await writer();
  const now = performance.now.bind(performance);
  let elapsed = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + elapsed);
  onTestFinished(() => { clock.mockRestore(); });
  fault.beforeAck = () => {
    rmSync(dir, { recursive: true });
    elapsed = 31_000;
  };
  const result = await execute(writer, base, 'update_task', {
    expectedSeq: 1, id: 'b', title: 'Confirmed',
  }, false);
  expect(result.next.state.task.entities.b.title).toBe('Confirmed');
  expect(writer.checkpointStatus()).toBe('save_failed');
  expect(await box.load()).toBeUndefined();
  expect(posts).toHaveLength(1);
});

test('stdio death between server append and ACK reconciles once despite a cached base', async ({ onTestFinished }) => {
  const { env, fault, rows, posts, box } = await journal(onTestFinished);
  const config = { ...env, SP_CHECKPOINT_DIR: env.SP_STATE_DIR, NODE_TLS_REJECT_UNAUTHORIZED: '1' };
  const transport = new StdioClientTransport({
    command: process.execPath, args: ['dist/server.js'], env: config, stderr: 'ignore',
  });
  const client = new Client({ name: 'recovery-test', version: '1' });
  await client.connect(transport);
  try {
    fault.beforeAck = () => { process.kill(transport.pid!, 'SIGKILL'); };
    await expect(client.callTool({ name: 'update_task', arguments: {
      expectedSeq: 1, id: 'b', title: 'Interrupted',
    } })).rejects.toThrow();
  } finally {
    fault.beforeAck = undefined;
    await client.close();
  }
  expect(posts).toHaveLength(1);
  const restart = connect(config);
  expect((await restart.pending())?.id === rows[1].op.id).toBe(true);
  const current = await restart();
  expect(restart.checkpointStatus()).toBe('bypassed');
  expect(current.state.task.entities.b.title).toBe('Interrupted');
  await runFlow(restart, current, 'sync_push', { operationId: rows[1].op.id }, true);
  expect(posts).toHaveLength(1);
  expect(await box.load()).toBeUndefined();
  const verified = connect(config);
  expect(await verified()).toEqual(current);
  expect(verified.checkpointStatus()).toBe('restored');
}, 15000);

test('only validated page boundaries resume and never become accepted on failure', async ({ onTestFinished }) => {
  const { env, rows, posts, snapshot } = await journal(onTestFinished);
  const config = { SP_SYNC_URL: env.SP_SYNC_URL, SP_SYNC_TOKEN: env.SP_SYNC_TOKEN,
    SP_ENCRYPTION_PASSWORD: env.SP_ENCRYPTION_PASSWORD, SP_CHECKPOINT_DIR: env.SP_STATE_DIR };
  for (let seq = 2; seq <= 4; seq++) {
    rows.push({ serverSeq: seq, receivedAt: Date.now(), op: {
      ...rows[0].op, id: randomUUID(), entityType: 'TASK', entityId: 't', opType: 'UPD',
      vectorClock: { lab: seq }, actionType: '[Task] Update Task Ui',
      payload: await encrypt(JSON.stringify({ actionPayload: {
        task: { id: 't', changes: { _hideSubTasksMode: 1 + seq % 2 } },
      }, entityChanges: [] }), env.SP_ENCRYPTION_PASSWORD),
    } });
  }
  const realNow = performance.now.bind(performance);
  let elapsed = 0;
  const time = vi.spyOn(performance, 'now').mockImplementation(() => realNow() + elapsed);
  const fetch = globalThis.fetch;
  const network = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async (input, init) => {
    const page = await fetch(String(input).replace('limit=500','limit=2'), init);
    elapsed = 6000;
    return page;
  }).mockRejectedValueOnce(Error());
  try {
    await expect(connect(config)()).rejects.toThrow('NETWORK');
  } finally { time.mockRestore(); network.mockRestore(); }
  const path = join(env.SP_STATE_DIR, readdirSync(env.SP_STATE_DIR).find(name => name.endsWith('.cache'))!);
  const interrupted = readFileSync(path);
  const restart = connect(config);
  const expected = await connect(env)();
  expect(await restart()).toEqual(expected);
  expect(restart.checkpointStatus()).toBe('resuming');
  const committed = connect(config);
  expect(await committed()).toEqual(expected);
  expect(committed.checkpointStatus()).toBe('restored');
  const full = readFileSync(path);
  writeFileSync(path, interrupted);
  const last = rows[3].op.id;
  rows[3].op.id = rows[0].op.id;
  await expect(connect(config)()).rejects.toThrow('ORDER');
  rows[3].op.id = last;
  rows[2].serverSeq = 9;
  await expect(connect(config)()).rejects.toThrow('ORDER');
  rows[2].serverSeq = 3;
  writeFileSync(path, interrupted);
  const writable = connect({ ...env, SP_CHECKPOINT_DIR: env.SP_STATE_DIR });
  expect(await writable()).toEqual(expected);
  expect(writable.checkpointStatus()).not.toBe('resuming');
  writeFileSync(path, interrupted);
  const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 181_000);
  try {
    const expired = connect(config);
    expect(await expired()).toEqual(expected);
    expect(expired.checkpointStatus()).toBe('rejected');
  } finally { later.mockRestore(); }
  await snapshot(expected.state);
  for (const candidate of [interrupted, full]) {
    writeFileSync(path, candidate);
    const repaired = connect(config);
    expect(await repaired()).toEqual(await connect(env)());
    expect(repaired.checkpointStatus()).toBe('rejected');
  }
  rows.splice(1);
  rows[0].op.id = randomUUID();
  writeFileSync(path, full);
  const reset = connect(config);
  expect(await reset()).toEqual(await connect(env)());
  expect(reset.checkpointStatus()).toBe('rejected');
  expect(posts).toHaveLength(0);
}, 15000);

test.for(['title','notes'])('restored field frontiers preserve concurrent %s semantics', { timeout: 15000 }, async (key, { onTestFinished }) => {
  const { env, rows } = await journal(onTestFinished);
  const config = { ...env, SP_CHECKPOINT_DIR: env.SP_STATE_DIR };
  const first = connect(env);
  const edit = await execute(first, await first(), 'update_task', {
    id: 'b', title: 'First', expectedSeq: 1,
  }, false);
  const warm = connect(config);
  const cached = await warm();
  const peer = connect({ ...env, SP_CLIENT_ID: randomUUID() });
  await execute(peer, await peer(), 'update_task', {
    id: 'b', [key]: 'Peer', expectedSeq: edit.next.seq,
  }, false);
  // The peer saw the root but not the first author's text edit.
  delete rows[2].op.vectorClock[env.SP_CLIENT_ID];
  const restart = connect(config);
  const paths = [() => warm(cached), () => restart(), () => connect(env)()];
  for (const read of paths) {
    if (key === 'title') await expect(read()).rejects.toThrow('CLOCK');
    else expect((await read()).state.task.entities.b).toMatchObject({ title: 'First', notes: 'Peer' });
  }
  expect(restart.checkpointStatus()).toBe('restored');
});

test('checkpoint verifies the remote root and tip before accepting a delta', async ({ onTestFinished }) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  onTestFinished(() => { vi.useRealTimers(); });
  const { env, fault, rows, snapshot, posts } = await journal(onTestFinished);
  const config = { ...env, SP_CHECKPOINT_DIR: env.SP_STATE_DIR };
  const writer = connect(config);
  const base = await writer();
  const file = join(env.SP_STATE_DIR, readdirSync(env.SP_STATE_DIR).find(name => name.endsWith('.cache'))!);
  const old = readFileSync(file);
  const truncated = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({
    ops: [rows[0]], latestSeq: 2, hasMore: false, snapshotVectorClock: rows[0].op.vectorClock,
  }));
  try {
    await expect(connect(config)()).rejects.toThrow('GAP');
  } finally { truncated.mockRestore(); }
  const rebuild = connect(config);
  expect(await rebuild(undefined, true)).toEqual(base);
  expect(rebuild.checkpointStatus()).toBe('bypassed');
  expect(readFileSync(file).equals(old)).toBe(false);
  const edit = await execute(writer, base, 'update_task', { id: 'b', title: 'Private edit', expectedSeq: 1 }, false);
  const restart = connect(config);
  expect(await restart()).toEqual(edit.next);
  expect(restart.checkpointStatus()).toBe('restored');
  const latest = readFileSync(file);
  for (const secret of [env.SP_SYNC_TOKEN, env.SP_ENCRYPTION_PASSWORD, rows[0].op.id, 'Private edit'])
    expect(latest.includes(secret)).toBe(false);
  expect(await connect(config)()).toEqual(await connect(env)());
  fault.offline = true;
  await expect(connect(config)()).rejects.toThrow('HTTP');
  fault.offline = false;
  await expect(connect({ ...config, SP_ENCRYPTION_PASSWORD: randomUUID() })()).rejects.toThrow('DECRYPT');
  for (const bytes of [old, latest.subarray(0, 40), Buffer.concat([latest, Buffer.of(1)])]) {
    writeFileSync(file, bytes);
    expect(await connect(config)()).toEqual(edit.next);
  }
  rows[1].op.id = randomUUID();
  const replaced = connect(config);
  expect(await replaced()).toEqual(await connect(env)());
  expect(replaced.checkpointStatus()).toBe('rejected');
  await snapshot(edit.next.state);
  expect(await connect(config)()).toEqual(await connect(env)());
  expect(posts).toHaveLength(1);
}, 20000);

test('a restored timer cannot post a second time delta on warm or cold replay', async ({ onTestFinished }) => {
  const { env, box, posts } = await journal(onTestFinished);
  const writer = connect(env);
  const base = await writer();
  await runFlow(writer, base, 'start_timer', { id: 't', expectedSeq: 1 }, true);
  const timer = (await box.timer())!.value;
  await expect(execute(writer, base, 'add_time_spent', {
    id: 't', date: timer.date, duration: 60000, expectedSeq: 1,
  }, true)).rejects.toThrow('CONFLICT');
  const stopped = await runFlow(writer, base, 'stop_timer', { sessionId: timer.sessionId, expectedSeq: 1 }, true);
  await box.start(timer);
  expect(writer.timerMatches(stopped.next, timer)).toBe(false);
  const cold = connect(env);
  const cursor = await cold();
  const args = { sessionId: timer.sessionId, expectedSeq: 2 };
  await expect(runFlow(cold, cursor, 'stop_timer', args, true)).rejects.toThrow('OUTBOX');
  const cachedEnv = { ...env, SP_CHECKPOINT_DIR: env.SP_STATE_DIR };
  await connect(cachedEnv)();
  const restored = connect(cachedEnv);
  const detached = await restored();
  expect(restored.checkpointStatus()).toBe('restored');
  expect(restored.timerMatches(detached, timer)).toBe(false);
  await expect(runFlow(restored, detached, 'stop_timer', args, true)).rejects.toThrow('OUTBOX');
  expect(await diagnose(['doctor'], env)).toMatchObject({ status: 3, output: { timer: 'detached' } });
  const limited = connect({ ...env, SP_ALLOW_DESTRUCTIVE_OPERATIONS: 'false' });
  const edit = await execute(limited, await limited(), 'update_task', { id: 'b', title: 'Unrelated', expectedSeq: 2 }, false);
  expect(edit.next.seq).toBe(3);
  const refreshed = await cold(cursor);
  args.expectedSeq = 3;
  await expect(runFlow(cold, refreshed, 'stop_timer', args, true)).rejects.toThrow('OUTBOX');
  await runFlow(cold, refreshed, 'cancel_timer', args, true);
  await runFlow(cold, refreshed, 'start_timer', { id: 't', expectedSeq: 3 }, true);
  expect(cold.timerMatches(refreshed, (await box.timer())!.value)).toBe(true);
  expect(posts).toHaveLength(2);
});

test('doctor reads the queue and timer without sending or exposing local data', async ({ onTestFinished }) => {
  const { env, posts, fault } = await journal(onTestFinished);
  const writer = connect(env);
  const base = await writer();
  expect(await diagnose(['doctor'], env)).toMatchObject({
    status: 0, output: { timer: 'idle', queue: 'empty', replay: 'ok' },
  });
  const timer = await runFlow(writer, base, 'start_timer', { id: 't', expectedSeq: 1 }, true);
  await runFlow(writer, base, 'prepare_task', { title: 'Private draft', projectId: 'INBOX_PROJECT', expectedSeq: 1 }, true);
  const pending = await writer.pending();
  const report = await diagnose(['diagnostics', 'export'], env);
  expect(report).toMatchObject({ status: 0, output: { timer: 'active', queue: 'pending', replay: 'ok' } });
  for (const secret of [env.SP_SYNC_TOKEN, env.SP_ENCRYPTION_PASSWORD, env.SP_CLIENT_ID,
    env.SP_STATE_DIR, pending!.id, 'Private draft', 'Synthetic', JSON.stringify(timer.data)])
    expect(JSON.stringify(report).includes(secret)).toBe(false);
  fault.offline = true;
  expect(await diagnose(['queue', 'status'], env)).toMatchObject({
    status: 0, output: { timer: 'active', queue: 'pending' },
  });
  expect(await diagnose(['sync', 'status'], env)).toMatchObject({ status: 3, output: { code: 'HTTP' } });
  expect((await writer.pending())?.id).toBe(pending!.id);
  expect(posts).toHaveLength(0);
  fault.offline = false;
  const peer = connect({ ...env, SP_CLIENT_ID: randomUUID() });
  await execute(peer, await peer(), 'update_task', { id: 'b', title: 'Remote edit', expectedSeq: 1 }, true);
  expect(await diagnose(['doctor'], env)).toMatchObject({
    status: 3, output: { queue: 'conflict', timer: 'active' },
  });
  expect((await writer.pending())?.id).toBe(pending!.id);
  expect(posts).toHaveLength(1);
});

test('REPAIR cold restart shares the incremental replay deadline', async ({ onTestFinished }) => {
  const { env, posts, snapshot } = await journal(onTestFinished);
  const pull = connect({ ...env, SP_SYNC_DIAGNOSTICS: 'true' });
  const diagnostics = vi.spyOn(console, 'error').mockImplementation(() => {});
  onTestFinished(() => { diagnostics.mockRestore(); });
  const base = await pull();
  await snapshot(base.state);
  const realFetch = globalThis.fetch;
  let elapsed = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => elapsed);
  const requests = vi.spyOn(globalThis, 'fetch').mockImplementation(async (...args) => {
    const result = await realFetch(...args);
    elapsed += 100_000;
    return result;
  });
  try {
    await expect(pull(base)).rejects.toThrow('PAGE_LIMIT');
    expect(JSON.parse(diagnostics.mock.calls.at(-1)![0])).toEqual({
      ready: false, elapsedMs: 200_000, checkpoint: 'disabled', limit: 'deadline',
    });
    expect(requests).toHaveBeenCalledTimes(2);
    expect(posts).toHaveLength(0);
  } finally {
    requests.mockRestore();
    clock.mockRestore();
  }
  expect((await pull()).seq).toBe(2);
});

test('confirmed batch prefix includes the item that required a refresh, without retrying its tail',async({onTestFinished})=>{
  const {env,posts,rows,fault}=await journal(onTestFinished);
  const writer=connect(env);
  fault.menuAfter=2;
  const items=['first','second','third'].map(title=>({title,projectId:'INBOX_PROJECT'}));
  const result=await runFlow(writer,await writer(),'batch_create_tasks',{expectedSeq:1,items},true);
  flowResults.batch_create_tasks.parse(result.data);
  expect(result).toMatchObject({next:{seq:4},error:{message:'APPLIED_REFRESH'},data:{
    status:'partial',failedIndex:null,unattempted:1,
    results:rows.slice(1,3).map(({op})=>({id:op.entityId,operationId:op.id,status:'confirmed'})),
  }});
  expect(await writer.pending()).toBeUndefined();
  expect(posts).toHaveLength(2);
  expect((await connect(env)()).state.task.ids).toHaveLength(4);
});

test('a clock regression on REPAIR blocks incremental and full refresh and invalidates the old write cursor',async({onTestFinished})=>{
  const {env,posts,snapshot}=await journal(onTestFinished);
  const writer=connect(env);
  const {next}=await execute(writer,await writer(),'update_task',{id:'t',title:'Saved',expectedSeq:1},true);
  const repair=await snapshot(next.state);
  repair.vectorClock={lab:3};
  await expect(writer(next)).rejects.toThrow('CLOCK');
  await expect(writer()).rejects.toThrow('CLOCK');
  await expect(execute(writer,next,'update_task',{id:'t',title:'Blocked',expectedSeq:2},true)).rejects.toThrow('OUTBOX');
  expect(posts).toHaveLength(1);
  Object.assign(repair.vectorClock,{[env.SP_CLIENT_ID]:1});
  expect((await writer()).seq).toBe(3);
});

test('a failed incremental LWW refresh revokes the write cursor until a valid reread', async ({onTestFinished}) => {
  const {env,posts,rows}=await journal(onTestFinished);
  const writer=connect(env);
  const base=await writer();
  const payload = await encrypt(JSON.stringify({
    actionPayload:{id:'t',title:'Resolved'},entityChanges:[],lwwUpdateMode:'patch',
  }),env.SP_ENCRYPTION_PASSWORD);
  const op = {
    id:randomUUID(),clientId:'peer',timestamp:Date.now(),schemaVersion:4,
    actionType:'[TASK] LWW Update',entityType:'TASK',opType:'UPD',entityId:'b',
    vectorClock:{lab:1,peer:1},isPayloadEncrypted:true,payload,
  };
  rows.push({op,serverSeq:2,receivedAt:Date.now()});
  await expect(writer(base)).rejects.toThrow('REFERENCE');
  await expect(execute(writer,base,'update_task',{id:'t',title:'Stale',expectedSeq:1},true)).rejects.toThrow('OUTBOX');
  expect(posts).toHaveLength(0);
  expect(await writer.pending()).toBeUndefined();
  op.entityId='t';
  const current=await writer(base);
  expect(current.state.task.entities.t.title).toBe('Resolved');
  expect(base.state.task.entities.t.title).toBe('Synthetic');
  const saved=await execute(writer,current,'update_task',{id:'t',notes:'Keep',expectedSeq:2},true);
  expect(saved.next.state.task.entities.t).toMatchObject({title:'Resolved',notes:'Keep'});
  expect(posts).toHaveLength(1);
});

test.for([true,false])('only disjoint field edits can replay the original delayed request (same field: %s)',async(same,{onTestFinished})=>{
  const {env,posts,box,fault}=await journal(onTestFinished);
  const writer=connect(env);
  const input={id:'t',title:'Delayed',expectedSeq:1};
  const base=await writer();
  fault.offline=true;
  await expect(execute(writer,base,'update_task',input,true)).rejects.toThrow('UNCONFIRMED');
  fault.offline=false;
  const original=(await box.load())!;
  const {id:operationId}=(await writer.pending())!;
  const peer=connect({...env,SP_CLIENT_ID:randomUUID()});
  await execute(peer,await peer(),'update_task',{id:'t',expectedSeq:1,[same?'title':'notes']:'Peer'},true);
  const restart=connect(env);
  const fresh=await restart();
  await expect(execute(restart,fresh,'update_task',input,true)).rejects.toThrow('CONFLICT');
  const retry=runFlow(restart,fresh,'sync_push',{operationId},true);
  if (same) {
    await expect(retry).rejects.toThrow('CONFLICT');
    expect(await box.load()).toEqual(original);
    expect(posts).toHaveLength(1);
    expect((await peer()).state.task.entities.t.title).toBe('Peer');
  } else {
    await expect(retry).rejects.toMatchObject({message:'APPLIED_REFRESH',data:{operationId,id:'t',status:'confirmed'}});
    expect(posts[1]).toBe(original.value.body);
    expect(await box.load()).toBeUndefined();
    expect((await peer()).state.task.entities.t).toMatchObject({title:'Delayed',notes:'Peer'});
  }
});

test('transient and unknown per-operation refusals keep the sealed request for exact retry', async ({onTestFinished}) => {
  const {env, posts, box, fault} = await journal(onTestFinished);
  const writer = connect(env);
  const input = {id:'t', title:'Retry', expectedSeq:1};
  const base = await writer();
  fault.rejection = 'INTERNAL_ERROR';
  await expect(execute(writer,base,'update_task',input,true)).rejects.toThrow('UNCONFIRMED');
  const original = await box.load();
  const operationId = (await writer.pending())!.id;
  for (const code of ['RATE_LIMITED', 'CLIENT_UPDATE_REQUIRED', 'UNKNOWN']) {
    fault.rejection = code;
    await expect(runFlow(writer,base,'sync_push',{operationId},true)).rejects.toThrow('UNCONFIRMED');
    expect(await box.load()).toEqual(original);
  }
  fault.rejection = '';
  const restart = connect(env);
  const result = await runFlow(restart,await restart(),'sync_push',{operationId},true);
  expect(result.next.state.task.entities.t.title).toBe('Retry');
  expect(new Set(posts)).toEqual(new Set([original!.value.body]));
  expect(await box.load()).toBeUndefined();
});

test.for(['CONFLICT_CONCURRENT','VALIDATION_FAILED'])('a durable %s survives loss of the control GET',async(code,{onTestFinished})=>{
  const {env,posts,box,fault}=await journal(onTestFinished);
  const writer=connect(env);
  const base=await writer();
  const input={id:'t',date:'2026-03-01',duration:60000,expectedSeq:1};
  const change=commands.update_worklog.prepare(base.state,input);
  const pending=await writer.prepare(base,change,{name:'update_worklog',input},apply(base.state,change,change.payload));
  const peer=connect({...env,SP_CLIENT_ID:randomUUID()});
  await execute(peer,await peer(),'add_time_spent',input,true);
  Object.assign(fault,{rejection:code,loseRead:true});
  await expect(pending.submit()).rejects.toThrow('UNCONFIRMED');
  const error=code==='VALIDATION_FAILED'?'REJECTED':'CONFLICT';
  expect((await box.load())?.value.rejection).toEqual({code:error,through:2});
  Object.assign(fault,{offline:false,rejection:'',loseRead:false});
  const restart=connect(env);
  const current=await restart();
  await expect(runFlow(restart,current,'sync_push',{operationId:pending.id},true)).rejects.toThrow(error);
  expect(posts).toHaveLength(2);
  expect(await box.load()).toBeUndefined();
  expect(current.state.task.entities.t.timeSpent).toBe(61250);
});

test.for(['archive_project', 'complete_project'] as const)('%s does not discard a concurrent task', {timeout:15000}, async (name, { onTestFinished }) => {
  const { env, rows, posts, box } = await journal(onTestFinished);
  const writer = connect(env);
  const { next: base } = await execute(writer, await writer(), 'create_project', { title: 'Race', expectedSeq: 1 }, false);
  const id = rows[1].op.entityId!;
  const other = connect({ ...env, SP_CLIENT_ID: randomUUID(), SP_STATE_DIR: mkdtempSync(join(env.SP_STATE_DIR, 'other-')) });
  await execute(other, await other(), 'create_task', { projectId: id, title: 'Concurrent', expectedSeq: 2 }, false);
  const task = rows[2].op.entityId!;
  await expect(execute(writer, base, name, { id, expectedSeq: 2 }, false)).rejects.toThrow('APPLIED_REFRESH');
  const cold = await connect(env)();
  expect(cold.state.project.entities[id]).toMatchObject({ isArchived: true, taskIds: [task] });
  expect(cold.state.task.entities[task]).toMatchObject({ projectId: id, isDone: false });
  expect(await box.load()).toBeUndefined();
  expect(posts).toHaveLength(3);
  // Missing the original snapshot is not the same as missing only the new task.
  delete rows[3].op.vectorClock.lab;
  await expect(connect(env)()).rejects.toThrow('CLOCK');
});

test('a populated project survives cached replay and a lost archive acknowledgement', async ({ onTestFinished }) => {
  const { env, rows, posts, fault, box } = await journal(onTestFinished);
  const writer = connect(env);
  await execute(writer, await writer(), 'create_project', { title: 'Archive me', expectedSeq: 1 }, false);
  const id = rows[1].op.entityId!;
  const cache = { ...env, SP_CHECKPOINT_DIR: mkdtempSync(join(env.SP_STATE_DIR, 'project-')) };
  const cachedWriter = connect(cache);
  const stale = await cachedWriter();
  await execute(writer, await writer(), 'create_task', { projectId: id, title: 'Open', expectedSeq: 2 }, false);
  const task = rows[2].op.entityId!;
  await expect(execute(cachedWriter, await cachedWriter(stale), 'archive_project', { id, expectedSeq: 2 }, false))
    .rejects.toThrow('CONFLICT');
  await expect(execute(writer, await writer(), 'complete_project', { id, expectedSeq: 3 }, false))
    .rejects.toThrow('UNSUPPORTED');
  expect(posts).toHaveLength(2);
  fault.loseReply = true;
  await expect(execute(writer, await writer(), 'archive_project', { id, expectedSeq: 3 }, false))
    .rejects.toThrow('UNCONFIRMED');
  fault.offline = fault.loseReply = false;
  const retry = connect(env);
  const { next } = await runFlow(retry, await retry(), 'sync_push', { operationId: rows[3].op.id }, false);
  expect(await box.load()).toBeUndefined();
  expect(posts).toHaveLength(3);
  const restarted = connect(cache);
  const archived = await restarted();
  expect(restarted.checkpointStatus()).toBe('restored');
  expect(archived.state.project.entities[id]).toMatchObject({ isArchived: true, taskIds: [task] });
  expect(archived.state.task).toEqual(next.state.task);
  const restored = await execute(restarted, archived, 'unarchive_project', { id, expectedSeq: 4 }, false);
  expect(restored.next.state.project.entities[id].isArchived).toBe(false);
  expect(restored.next.state.task).toEqual(next.state.task);
}, 15000);

test('a late menu can miss title and visibility but must observe project creation',async({onTestFinished})=>{
  const {env,rows,fault}=await journal(onTestFinished);
  const writer=connect(env);
  await execute(writer,await writer(),'create_project',{title:'Original',expectedSeq:1},true);
  const id=rows[1].op.entityId!;
  await execute(writer,await writer(),'update_project',{id,title:'Renamed',expectedSeq:2},true);
  fault.menuAfter=3;
  await expect(execute(writer,await writer(),'set_project_hidden',{id,hidden:true,expectedSeq:3},true))
    .rejects.toThrow('APPLIED_REFRESH');
  const menu=rows[4].op;
  menu.vectorClock={...rows[1].op.vectorClock,menu:1};
  const readEnv={...env,SP_MODE:'read-only',SP_ALLOW_DESTRUCTIVE_OPERATIONS:'false'};
  const reader=connect(readEnv);
  const cursor=await reader();
  expect(cursor.state.project.entities[id]).toMatchObject({title:'Renamed',isHiddenFromMenu:true});
  expect(cursor.state.menuTree).toMatchObject({projectTree:[{id:'INBOX_PROJECT',k:'p'}]});
  const rename=rows[2].op;
  rows[4].op=rows[3].op;
  rows[3].op=rename;
  rows[2].op=menu;
  const reversed=await connect(readEnv)();
  expect(reversed.state).toEqual(cursor.state);
  expect(reversed.clock).toEqual(cursor.clock);
  const other={...rename,id:randomUUID(),clientId:'other',vectorClock:{...menu.vectorClock,other:1}};
  const hidden=rows[4].op;
  rows[4].op=other;
  await expect(connect(readEnv)()).rejects.toThrow('CLOCK');
  rows[4].op=hidden;
  menu.vectorClock={lab:1,menu:1};
  await expect(connect(readEnv)()).rejects.toThrow('CLOCK');
});

test.for([false,true])('a concurrent text edit and menu update both survive receipt proof after restart (cache %s)',async(enabled,{onTestFinished})=>{
  const {env,posts,box,fault}=await journal(onTestFinished);
  if (enabled) Object.assign(env, { SP_CHECKPOINT_DIR: env.SP_STATE_DIR });
  const writer=connect(env);
  const base=await writer();
  const input={id:'t',notes:'local',expectedSeq:1};
  const change=commands.update_task.prepare(base.state,input);
  const pending=await writer.prepare(base,change,{name:'update_task',input},apply(base.state,change,change.payload));
  const peer=connect({...env,SP_CLIENT_ID:randomUUID()});
  fault.menuAfter=1;
  await expect(execute(peer,await peer(),'update_task',{id:'b',title:'remote',expectedSeq:1},true))
    .rejects.toThrow('APPLIED_REFRESH');
  fault.loseReply=true;
  await expect(pending.submit()).rejects.toThrow('UNCONFIRMED');
  fault.offline=false;
  const restart=connect(env);
  const cursor=await restart();
  await expect(runFlow(restart,cursor,'sync_push',{operationId:pending.id},true)).rejects.toThrow('APPLIED_REFRESH');
  expect(cursor.state.menuTree).toMatchObject({projectTree:[{id:'INBOX_PROJECT',k:'p'}]});
  expect(cursor.state.task.entities).toMatchObject({t:{notes:'local'},b:{title:'remote'}});
  expect(posts).toHaveLength(2);
  expect(await box.load()).toBeUndefined();
});

test('an unsent legacy creation beyond the upload clock limit stays inspectable and cancellable',async({onTestFinished})=>{
  const {env,box,posts}=await journal(onTestFinished);
  const writer=connect(env);
  await runFlow(writer,await writer(),'prepare_task',{title:'Never sent',projectId:'INBOX_PROJECT',expectedSeq:1},true);
  const saved=(await box.load())!;
  const request=JSON.parse(saved.value.body);
  request.ops[0].vectorClock[env.SP_CLIENT_ID]=100_000_001;
  await box.replace(saved.sealed,{...saved.value,body:JSON.stringify(request)});
  const restart=connect(env);
  const current=await restart();
  const operationId=request.ops[0].id;
  expect((await runFlow(restart,current,'get_pending_operations',{},true)).data)
    .toMatchObject({items:[{operationId,prepared:true}]});
  await expect(runFlow(restart,current,'sync_push',{operationId},true)).rejects.toThrow('CLOCK');
  await runFlow(restart,current,'cancel_prepared_task',{operationId,expectedSeq:1},true);
  expect(posts).toHaveLength(0);
  expect(await box.load()).toBeUndefined();
});

test('after a delayed POST loses both responses, the same process can prove the receipt',async({onTestFinished})=>{
  const {env,posts,box,fault}=await journal(onTestFinished);
  const writer=connect(env);
  const base=await writer();
  fault.offline=true;
  await expect(execute(writer,base,'update_task',{id:'t',title:'Mine',expectedSeq:1},true)).rejects.toThrow('UNCONFIRMED');
  fault.offline=false;
  const operationId=(await writer.pending())!.id;
  const peer=connect({...env,SP_CLIENT_ID:randomUUID()});
  await execute(peer,await peer(),'update_task',{id:'b',notes:'Peer',expectedSeq:1},true);
  const fresh=await writer(base);
  fault.loseReply=true;
  await expect(runFlow(writer,fresh,'sync_push',{operationId},true)).rejects.toThrow('UNCONFIRMED');
  fault.offline=false;
  const observed=await writer(fresh);
  expect(observed.state.task.entities).toMatchObject({t:{title:'Mine'},b:{notes:'Peer'}});
  await expect(runFlow(writer,observed,'sync_push',{operationId},true)).rejects.toMatchObject({
    message:'APPLIED_REFRESH',data:{operationId,status:'confirmed'},
  });
  expect(posts).toHaveLength(2);
  expect(await box.load()).toBeUndefined();
});

test('only the exact pinned server clock clamp can change the pending timestamp', async ({onTestFinished})=>{
  const {env,box,posts,rows,fault}=await journal(onTestFinished);
  const writer=connect(env);
  fault.loseReply=true;
  await expect(execute(writer,await writer(),'update_task',{id:'t',notes:'Mine',expectedSeq:1},true))
    .rejects.toThrow('UNCONFIRMED');
  fault.offline=false;
  const row=rows[1];
  row.receivedAt=row.op.timestamp-120000;
  row.op.timestamp=row.receivedAt+59999;
  const retry=async()=>{
    const restarted=connect(env);
    return runFlow(restarted,await restarted(),'sync_push',{operationId:row.op.id},true);
  };
  await expect(retry()).rejects.toThrow('UNCONFIRMED');
  expect(await box.load()).toBeDefined();
  row.op.timestamp++;
  expect((await retry()).next.state.task.entities.t.notes).toBe('Mine');
  expect(posts).toHaveLength(1);
  expect(await box.load()).toBeUndefined();
});

test('counters that would be stripped by the server never enter the queue',async({onTestFinished})=>{
  const {env,rows,box,posts}=await journal(onTestFinished);
  for (const [k,v] of [[env.SP_CLIENT_ID,100_000_000],['peer',100_000_001]] as const) {
    rows[0].op.vectorClock={lab:1,[k]:v};
    const writer=connect(env);
    await expect(execute(writer,await writer(),'update_task',{id:'t',notes:'Mine',expectedSeq:1},true))
      .rejects.toThrow('CLOCK');
    expect(await box.load()).toBeUndefined();
  }
  expect(posts).toHaveLength(0);
});

test.for(['round_time_spent','update_worklog'])('an old %s additive request cannot pass a concurrent timer',async(name,{onTestFinished})=>{
  const {env,box,posts}=await journal(onTestFinished);
  const writer=connect(env);
  const base=await writer();
  const input={id:'t',date:'2026-03-01',duration:60000,expectedSeq:1};
  const old=commands.add_time_spent.prepare(base.state,input);
  const {id:operationId}=await writer.prepare(base,old,{name,input},apply(base.state,old,old.payload));
  const original=await box.load();
  const peer=connect({...env,SP_CLIENT_ID:randomUUID()});
  await execute(peer,await peer(),'add_time_spent',{...input,duration:30000},true);
  const restart=connect(env);
  await expect(runFlow(restart,await restart(),'sync_push',{operationId},true)).rejects.toThrow('CONFLICT');
  expect(posts).toHaveLength(1);
  expect(await box.load()).toEqual(original);
  expect((await peer()).state.task.entities.t.timeSpent).toBe(31250);
});

test('a prepared task requires an explicit push; a same-state repair preserves both queue and running timer',async({onTestFinished})=>{
  const {env,posts,snapshot,box}=await journal(onTestFinished);
  const writer=connect(env);
  const base=await writer();
  await runFlow(writer,base,'start_timer',{id:'t',expectedSeq:1},true);
  const sessionId=(await box.timer())!.value.sessionId;
  const input={projectId:'INBOX_PROJECT',title:'Prepared',expectedSeq:1};
  await runFlow(writer,base,'prepare_task',input,true);
  await expect(execute(writer,base,'create_task',input,true)).rejects.toThrow('PENDING');
  const operationId=(await writer.pending())!.id;
  await snapshot(base.state);
  const next=connect(env);
  const repaired=await next();
  await runFlow(next,repaired,'rebase_prepared_task',{operationId,expectedSeq:2},true);
  expect(posts).toHaveLength(0);
  const pushed=await runFlow(next,repaired,'sync_push',{operationId},true);
  const stopped=await runFlow(next,pushed.next,'stop_timer',{sessionId,expectedSeq:3},true);
  expect(stopped.next.seq).toBe(4);
  expect(stopped.next.state.task.entities.t.timeSpent).toBeGreaterThan(1250);
  expect(await box.timer()).toBeUndefined();
  expect(posts).toHaveLength(2);
});

test('a replaced journal permits diagnosis and explicit cancellation, never upload to the replacement',async({onTestFinished})=>{
  const {env,posts,box,snapshot}=await journal(onTestFinished);
  const writer=connect(env);
  const base=await writer();
  await runFlow(writer,base,'start_timer',{id:'t',expectedSeq:1},true);
  const {sessionId}=(await box.timer())!.value;
  await runFlow(writer,base,'prepare_task',{title:'Never sent',projectId:'INBOX_PROJECT',expectedSeq:1},true);
  const operationId=(await writer.pending())!.id;
  const changed=structuredClone(base.state);
  changed.task.entities.t.title='Replaced';
  await snapshot(changed);
  const limited=connect({...env,SP_ALLOW_DESTRUCTIVE_OPERATIONS:'false'});
  const current=await limited();
  expect((await runFlow(limited,current,'get_active_timer',{},false)).data).toMatchObject({timer:{sessionId,detached:true}});
  const args={operationId,expectedSeq:2};
  await expect(runFlow(limited,current,'cancel_prepared_task',args,true)).rejects.toThrow('FORBIDDEN');
  const next=await writer(base);
  await expect(runFlow(writer,next,'rebase_prepared_task',args,true)).rejects.toThrow('OUTBOX');
  await expect(runFlow(writer,next,'cancel_prepared_task',{...args,operationId:randomUUID()},true)).rejects.toThrow('NOT_FOUND');
  const stale=(await writer.pending())!;
  await runFlow(writer,next,'cancel_prepared_task',args,true);
  expect(await box.load()).toBeUndefined();
  expect(()=>stale.cancelTask(next)).toThrow('CONFLICT');
  const stop={sessionId,expectedSeq:2};
  await expect(runFlow(writer,next,'stop_timer',stop,true)).rejects.toThrow('OUTBOX');
  await runFlow(writer,next,'cancel_timer',stop,true);
  expect(await box.timer()).toBeUndefined();
  expect(posts).toHaveLength(0);
});

test('a claimed head cannot be cancelled even if the acknowledgement was lost',async({onTestFinished})=>{
  const {env,posts,box,fault}=await journal(onTestFinished);
  const writer=connect(env);
  const base=await writer();
  await runFlow(writer,base,'prepare_task',{title:'Claimed',projectId:'INBOX_PROJECT',expectedSeq:1},true);
  const stale=(await writer.pending())!;
  fault.loseReply=true;
  await expect(stale.resume(base)).rejects.toThrow('UNCONFIRMED');
  expect(()=>stale.cancelTask(base)).toThrow('CONFLICT');
  const claimed=(await writer.pending())!;
  expect(()=>claimed.cancelTask(base)).toThrow('CONFLICT');
  expect((await box.load())?.value.prepared).toBe(false);
  fault.offline=false;
  await runFlow(writer,await writer(),'sync_push',{operationId:claimed.id},true);
  expect(posts).toHaveLength(1);
});

test('skip permission follows the encrypted change even when a saved intent is inconsistent',async({onTestFinished})=>{
  const {env,box,posts,snapshot,fault}=await journal(onTestFinished);
  const writer=connect(env);
  const initial=await writer();
  const state=structuredClone(initial.state);
  Object.assign(state.taskRepeatCfg!.entities.r,{repeatCycle:'DAILY',isPaused:false,
    startDate:'2099-01-01',lastTaskCreationDay:'2099-01-01'});
  await snapshot(state);
  fault.loseReply=true;
  const input={id:'r',date:'2099-01-02',expectedSeq:2};
  await expect(execute(writer,await writer(),'skip_occurrence',input,true)).rejects.toThrow('UNCONFIRMED');
  fault.offline=false;
  const saved=(await box.load())!;
  const sealed=await box.replace(saved.sealed,{...saved.value,intent:{name:'update_recurrence',input}});
  const operationId=(await writer.pending())!.id;
  for (const repair of [false,true]) {
    if (repair) await snapshot((await writer()).state);
    const limited=connect({...env,SP_ALLOW_DESTRUCTIVE_OPERATIONS:'false'});
    await expect(runFlow(limited,await limited(),'sync_push',{operationId},false)).rejects.toThrow('FORBIDDEN');
    expect((await box.load())?.sealed).toBe(sealed);
  }
  expect(posts).toHaveLength(1);
});

test('timer shortening requires destructive permission, including after a lost response',async({onTestFinished})=>{
  const {env,box,posts,rows,fault}=await journal(onTestFinished);
  const limited=connect({...env,SP_ALLOW_DESTRUCTIVE_OPERATIONS:'false'});
  const timer={id:'t',sessionId:randomUUID(),startedAt:Date.now()-3600000,root:rows[0].op.id,date:'2026-03-01'};
  await box.start(timer);
  const input={sessionId:timer.sessionId,expectedSeq:1,endedAt:timer.startedAt+1};
  await expect(runFlow(limited,await limited(),'stop_timer',input,false)).rejects.toThrow('FORBIDDEN');
  await expect(runFlow(limited,await limited(),'stop_timer',input,true)).rejects.toThrow('FORBIDDEN');
  expect(posts).toHaveLength(0);
  const authorized=connect(env);
  fault.loseReply=true;
  await expect(runFlow(authorized,await authorized(),'stop_timer',input,true)).rejects.toThrow('UNCONFIRMED');
  fault.offline=false;
  const operationId=rows[1].op.id;
  expect(await diagnose(['doctor'], env)).toMatchObject({ status: 0, output: { timer: 'observed', queue: 'observed' } });
  await expect(runFlow(limited,await limited(),'sync_push',{operationId},false)).rejects.toThrow('FORBIDDEN');
  expect((await box.timer())?.value).toEqual(timer);
  await runFlow(authorized,await authorized(),'sync_push',{operationId},true);
  expect(await box.timer()).toBeUndefined();
  // A legacy backup lacks a cursor proof. Its wall clock can be ahead of the journal.
  await box.start({ ...timer, startedAt: rows[1].op.timestamp + 60000 });
  const restored = connect(env);
  await expect(runFlow(restored, await restored(), 'stop_timer',
    { sessionId: timer.sessionId, expectedSeq: 2 }, true)).rejects.toThrow('OUTBOX');
  expect(posts).toHaveLength(1);
});

test('alpha.2 queue survives the expanded state proof before and after the first POST',async ({onTestFinished})=>{
  const {env,box,posts,fault}=await journal(onTestFinished);
  const first=connect(env);
  const base=await first();
  const input={id:'t',expectedSeq:1,notes:'kept'};
  const change=commands.update_task.prepare(base.state,input);
  const expected=apply(structuredClone(base.state),change,change.payload);
  const {task,project,tag,planner,note,taskRepeatCfg,simpleCounter,archiveYoung,archiveOld,menuTree}=expected;
  const previous={task,project,tag,planner,note,taskRepeatCfg,simpleCounter,archiveYoung,archiveOld,menuTree};
  const canonical=JSON.stringify(previous,(k,v)=>k==='modified' && typeof v==='number'?undefined:
    v && typeof v==='object' && !Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(key=>[key,v[key]])):v);
  const outcome=createHash('sha256').update(canonical).digest('hex');
  const {id:operationId}=await first.prepare(base,change,{name:'update_task',input},expected);
  const row=(await box.load())!;
  expect(row.value.outcome).toMatch(/^v2:/);
  await box.replace(row.sealed,{...row.value,outcome});
  const restart=connect(env);
  fault.loseReply=true;
  await expect(runFlow(restart,await restart(),'sync_push',{operationId},true)).rejects.toThrow('UNCONFIRMED');
  fault.offline=false;
  const last=connect(env);
  const result=await runFlow(last,await last(),'sync_push',{operationId},true);
  expect(result.next.state.task.entities.t.notes).toBe('kept');
  expect(await box.load()).toBeUndefined();
  expect(posts).toHaveLength(1);
});

test('a late receipt cannot erase a successor or turn a confirmed delivery into a failed write', async ({onTestFinished}) => {
  const {env,posts,box}=await journal(onTestFinished);
  const writer=connect(env);
  const base=await writer();
  const input={expectedSeq:1,id:'t',title:'First'};
  const change=commands.update_task.prepare(base.state,input);
  const delivered=await writer.send(base,change,{name:'update_task',input},apply(base.state,change,change.payload));
  const other=connect(env);
  const current=await other();
  await runFlow(other,current,'sync_push',{operationId:delivered.id},true);
  await runFlow(other,current,'prepare_task',{expectedSeq:2,projectId:'INBOX_PROJECT',title:'Second'},true);
  const successor=await box.load();
  expect(successor?.value.prepared).toBe(true);
  await expect(delivered.confirm()).rejects.toMatchObject({
    message:'APPLIED_OUTBOX',data:{status:'confirmed',id:'t',operationId:delivered.id},next:{seq:2},
  });
  expect(await box.load()).toEqual(successor);
  expect(posts).toHaveLength(1);
});

test('only the author of the last completion can resume a missing recurrence anchor', async ({onTestFinished}) => {
  const {env,posts,snapshot}=await journal(onTestFinished);
  const writer=connect(env);
  const created=await execute(writer,await writer(),'create_task',{title:'Repeat',projectId:'INBOX_PROJECT',expectedSeq:1},true);
  const id=created.data.id!;
  const planned=structuredClone(created.next.state);
  planned.task.entities[id].dueDay='2099-01-01';
  await snapshot(planned);
  const rule=await execute(writer,await writer(),'create_recurrence',{id,repeatEvery:2,repeatFromCompletionDate:true,expectedSeq:3},true);
  const base=(await execute(writer,rule.next,'resume_recurrence',{id:rule.data.id,expectedSeq:4},true)).next;
  const input={id,expectedSeq:5};
  const change=commands.complete_task.prepare(base.state,input);
  const sent=await writer.send(base,change,{name:'complete_task',input},
    apply(structuredClone(base.state),change,change.payload));
  await sent.confirm();
  const peer=connect({...env,SP_CLIENT_ID:randomUUID()});
  await expect(execute(peer,await peer(),'complete_task',{id,expectedSeq:6},true)).rejects.toThrow('CONFLICT');
  const restart=connect(env);
  const resumed=await execute(restart,await restart(),'complete_task',{id,expectedSeq:6},true);
  expect(resumed.next.state.task.entities[id].doneOn).toBe(sent.next.state.task.entities[id].doneOn);
  expect(resumed.next.state.taskRepeatCfg!.entities[rule.data.id!].startDate).not.toBe('2099-01-01');
  expect(posts).toHaveLength(5);
});

test.for(['delete_menu_folder','delete_recurrence'] as const)('%s requires exclusive mode even through queue recovery',async(name,{onTestFinished})=>{
  const {env,posts,box,snapshot}=await journal(onTestFinished);
  const s=schema.parse(fixture());
  s.menuTree={projectTree:[],tagTree:[{id:'folder',name:'Empty',k:'f',children:[]}]};
  s.taskRepeatCfg!.entities.r.isPaused=true;
  s.task.entities.t.repeatCfgId='r';
  s.archiveYoung!.task.entities.a.repeatCfgId='r';
  await snapshot(s);
  const shared=connect(env);
  const base=await shared();
  const input=name==='delete_recurrence' ? {id:'r',title:'Recurring',expectedSeq:2} :
    {id:'folder',name:'Empty',menuType:'TAG',expectedSeq:2};
  const preview=await execute(shared,base,name,{...input,dryRun:true},true);
  expect(preview.data).toMatchObject({affectedIds:name==='delete_recurrence'?['r','t','a']:['folder']});
  await expect(execute(shared,base,name,input,true)).rejects.toThrow('EXCLUSIVE_REQUIRED');
  const writer=connect({...env,SP_EXCLUSIVE_WRITER:'true'});
  const before=await writer();
  const change=commands[name].prepare(before.state,input);
  const prepared=await writer.prepare(before,change,{name,input},apply(structuredClone(before.state),change,change.payload));
  const head=await box.load();
  for (const flow of ['sync_push','sync_now'] as const) {
    const restarted=connect(env);
    await expect(runFlow(restarted,await restarted(),flow,{operationId:prepared.id},true)).rejects.toThrow('EXCLUSIVE_REQUIRED');
  }
  expect(await box.load()).toEqual(head);
  expect(posts).toHaveLength(0);
});

test('destructive permission alone allows cascade previews, never a new POST or retry', async ({onTestFinished}) => {
  const {env,box,posts,fault}=await journal(onTestFinished);
  const shared=connect(env);
  const project=await execute(shared,await shared(),'create_project',{title:'Empty',expectedSeq:1},true);
  const tag=await execute(shared,project.next,'create_tag',{title:'Unused',expectedSeq:2},true);
  const task=await execute(shared,tag.next,'create_task',{title:'Done',projectId:'INBOX_PROJECT',expectedSeq:3},true);
  const id=task.data.id!;
  const {next:base}=await execute(shared,task.next,'complete_task',{id,expectedSeq:4},true);
  for (const [name,args] of [
    ['delete_task',{id,title:'Done'}],
    ['archive_task',{id}],
    ['delete_project',{id:project.data.id,title:'Empty'}],
    ['delete_tag',{id:tag.data.id,title:'Unused'}],
  ] as const) {
    const input={...args,expectedSeq:base.seq};
    const preview=await execute(shared,base,name,{...input,dryRun:true},true);
    expect(preview.data).toMatchObject({status:'preview',affectedIds:[args.id]});
    await expect(execute(shared,base,name,input,true)).rejects.toThrow('EXCLUSIVE_REQUIRED');
  }
  const batch={items:[{id,title:'Done'}],expectedSeq:base.seq};
  await expect(runFlow(shared,base,'batch_delete_tasks',batch,true)).rejects.toThrow('EXCLUSIVE_REQUIRED');
  expect(await box.load()).toBeUndefined();
  expect(posts).toHaveLength(4);
  const exclusive=connect({...env,SP_EXCLUSIVE_WRITER:'true'});
  const before=await exclusive();
  const input={id,title:'Done',expectedSeq:base.seq};
  const change=commands.delete_task.prepare(before.state,input);
  const prepared=await exclusive.prepare(before,change,{name:'delete_task',input},
    apply(structuredClone(before.state),change,change.payload));
  const pending=await box.load();
  for (const flow of ['sync_push','sync_now'] as const) {
    const restart=connect(env);
    await expect(runFlow(restart,await restart(),flow,{operationId:prepared.id},true)).rejects.toThrow('EXCLUSIVE_REQUIRED');
  }
  await expect(execute(shared,base,'delete_task',input,true)).rejects.toThrow('EXCLUSIVE_REQUIRED');
  expect(await box.load()).toEqual(pending);
  expect(posts).toHaveLength(4);
  fault.loseReply=true;
  await expect(prepared.submit()).rejects.toThrow('UNCONFIRMED');
  fault.offline=false;
  const restart=connect(env);
  const reconciled=await runFlow(restart,await restart(),'sync_push',{operationId:prepared.id},true);
  expect(reconciled.next.state.task.entities[id]).toBeUndefined();
  expect(posts).toHaveLength(5);
  expect(await box.load()).toBeUndefined();
});

test('revoking destructive permission blocks counter decreases and archiving even without session days', async ({onTestFinished}) => {
  const {env,box,posts}=await journal(onTestFinished);
  const writer=connect({...env,SP_EXCLUSIVE_WRITER:'true'});
  const created=await execute(writer,await writer(),'create_task',{title:'Archive',projectId:'INBOX_PROJECT',expectedSeq:1},true);
  const completed=await execute(writer,created.next,'complete_task',{id:created.data.id,expectedSeq:2},true);
  const habit=await execute(writer,completed.next,'create_habit',{title:'Count',expectedSeq:3},true);
  const day={id:habit.data.id!,date:'2026-03-01'};
  const {next:base}=await execute(writer,habit.next,'increment_habit',{...day,expectedSeq:4},true);
  const limited=connect({...env,SP_ALLOW_DESTRUCTIVE_OPERATIONS:'false'});
  const current=await limited();
  for (const [name,args,alias] of [
    ['archive_task',{id:created.data.id},'restore_task'],
    ['decrement_habit',day,'increment_habit'],
  ] as const) {
    const input={...args,expectedSeq:base.seq};
    const change=commands[name].prepare(base.state,input);
    const expected=apply(structuredClone(base.state),change,change.payload);
    await expect(limited.prepare(current,change,{name:alias,input},expected)).rejects.toThrow('FORBIDDEN');
    const queued=await writer.prepare(base,change,{name,input},expected);
    const head=(await box.load())!;
    await expect(runFlow(limited,current,'sync_push',{operationId:queued.id},false)).rejects.toThrow('FORBIDDEN');
    expect(await box.load()).toEqual(head);
    expect(box.confirmed(head.sealed)).toBe(true);
  }
  expect(posts).toHaveLength(4);
  const plus=await execute(limited,current,'increment_habit',{...day,expectedSeq:base.seq},false);
  expect(plus.next.state.simpleCounter?.entities[day.id].countOnDay[day.date]).toBe(2);
});

test('destructive UPD checks survive restart, retries and direct transport calls', async ({
  onTestFinished,
}) => {
  const { env, box, posts, fault } = await journal(onTestFinished);
  const restricted = { ...env, SP_ALLOW_DESTRUCTIVE_OPERATIONS: 'false' };
  const input = { id: 't', expectedSeq: 1, date: '2026-03-01', duration: 500 };
  const writer = connect(env);
  const base = await writer();
  const name = 'remove_time_spent';
  const change = commands[name].prepare(base.state, input);
  const expected = apply(structuredClone(base.state), change, change.payload);
  const first = await writer.prepare(base, change, { name, input }, expected);
  fault.duplicate = true;
  await expect(first.submit()).rejects.toThrow('UNCONFIRMED');
  const original = await box.load();
  expect(original?.value.body).toBe(posts[0]);
  const reader = connect({ ...restricted, SP_MODE: 'read-only' });
  expect(await reader.pending()).toBeUndefined();
  expect(reader.start).toBeUndefined();
  await expect(reader.send(await reader(), change, { name, input }, expected)).rejects.toThrow('CONFIG');
  const limited = connect(restricted);
  const current = await limited();
  for (const flow of ['sync_push', 'sync_now'] as const)
    await expect(runFlow(limited, current, flow, { operationId: first.id }, true)).rejects.toThrow('FORBIDDEN');
  await expect(execute(limited, current, name, input, true)).rejects.toThrow('FORBIDDEN');
  await expect(limited.prepare(current, change, { name: 'add_time_spent', input }, expected))
    .rejects.toThrow('FORBIDDEN');
  const add = commands.add_time_spent.prepare(current.state, input);
  for (const intent of ['round_time_spent', 'update_worklog', 'skip_occurrence', 'unregistered'])
    await expect(limited.send(current, add, { name: intent, input }, expected)).rejects.toThrow('FORBIDDEN');
  expect(await box.load()).toEqual(original);
  expect(posts).toHaveLength(1);
  fault.duplicate = false;
  const restarted = connect(env);
  const altered = await box.replace(original!.sealed, { ...original!.value, outcome: 'not-proven' });
  const mismatch = await restarted();
  await expect((await restarted.pending())!.resume(mismatch)).rejects.toThrow('UNCONFIRMED');
  expect(posts).toHaveLength(1);
  await box.replace(altered, original!.value);
  const fresh = await restarted();
  const stale = (await restarted.pending())!;
  const result = await runFlow(restarted, fresh, 'sync_push', { operationId: first.id }, true);
  expect(result.next.state.task.entities.t.timeSpent).toBe(750);
  expect(posts[1]).toBe(posts[0]);
  expect(await box.load()).toBeUndefined();
  await expect(stale.resume(fresh)).rejects.toThrow('OUTBOX');
  await expect(first.submit()).rejects.toThrow('OUTBOX');
  expect(posts).toHaveLength(2);
});

test('observing a destructive operation after restart does not grant permission to settle it', async ({
  onTestFinished,
}) => {
  const { env, box, posts, fault } = await journal(onTestFinished);
  const first = connect(env);
  fault.loseReply = true;
  const input = { id: 't', expectedSeq: 1, date: '2026-03-01', duration: 300000 };
  await expect(execute(first, await first(), 'update_worklog', input, true)).rejects.toThrow('UNCONFIRMED');
  fault.offline = false;
  const original = (await box.load())!;
  expect(await diagnose(['sync', 'status'], env)).toMatchObject({
    status: 0, output: { queue: 'observed' },
  });
  expect(await box.load()).toEqual(original);
  const restricted = connect({ ...env, SP_ALLOW_DESTRUCTIVE_OPERATIONS: 'false' });
  const observed = await restricted();
  expect(observed.state.task.entities.t.timeSpent).toBe(300000);
  const operationId = (await restricted.pending())!.id;
  await expect(runFlow(restricted, observed, 'sync_now', { operationId }, false)).rejects.toThrow('FORBIDDEN');
  expect(await box.load()).toEqual(original);
  const authorized = connect(env);
  const result = await runFlow(authorized, await authorized(), 'sync_push', { operationId }, true);
  expect(result.data).toMatchObject({ status: 'confirmed', operationId });
  expect(await box.load()).toBeUndefined();
  expect(posts).toHaveLength(1);
});

test('43: retained operation + causal REPAIR prove a lost stop_timer without a second POST', async ({
  onTestFinished,
}) => {
  const { env, box, posts, rows, fault, snapshot } = await journal(onTestFinished);
  const writer = connect(env);
  const base = await writer();
  const date = '2026-03-01';
  const sessionId = randomUUID();
  const startedAt = Date.now() - 60000;
  await writer.start!({ id: 't', sessionId, startedAt, date, root: rows[0].op.id });
  fault.loseReply = true;
  await expect(runFlow(writer, base, 'stop_timer', {
    expectedSeq: 1, sessionId, endedAt: startedAt + 50000,
  }, true)).rejects.toThrow('UNCONFIRMED');
  fault.offline = false;
  const original = (await box.load())!;
  const id = rows[1].op.id;
  const timer = await box.timer();
  const applied = await writer();
  expect(applied.state.task.entities.t.timeSpentOnDay?.[date]).toBe(51250);
  await expect((await writer.pending())!.resume(base)).rejects.toThrow('OUTBOX');
  const repair = await snapshot(applied.state);
  const repaired = await writer(base);
  expect(repaired.seq).toBe(3);
  expect([...repaired.seen]).toEqual([repair.id]);
  await expect((await writer.pending())!.resume(base)).rejects.toThrow('OUTBOX');
  const retry = async () => {
    const restart = connect(env);
    return runFlow(restart, await restart(), 'sync_push', { operationId: id }, true);
  };
  fault.pruned = true;
  await expect(retry()).rejects.toThrow('UNCONFIRMED');
  fault.pruned = false;
  const accepted = rows[1].op;
  for (const altered of [
    { id: randomUUID() },
    { payload: rows[0].op.payload },
    { timestamp: accepted.timestamp - 1 },
    { vectorClock: { lab: 1, [env.SP_CLIENT_ID]: 2 } },
  ]) {
    rows[1].op = { ...accepted, ...altered };
    await expect(retry()).rejects.toThrow('UNCONFIRMED');
  }
  rows[1].op = accepted;
  const savedRepair = structuredClone(repair);
  repair.payload = String(rows[0].op.payload);
  await expect(retry()).rejects.toThrow('UNCONFIRMED');
  Object.assign(repair, savedRepair, { vectorClock: { lab: 3 } });
  await expect(retry()).rejects.toThrow('UNCONFIRMED');
  Object.assign(repair, savedRepair, { opType: 'BACKUP_IMPORT', repairBaseServerSeq: undefined });
  await expect(retry()).rejects.toThrow('OUTBOX');
  expect(await box.load()).toEqual(original);
  expect(await box.timer()).toEqual(timer);
  Object.assign(repair, savedRepair);
  await expect(retry()).rejects.toThrow('APPLIED_REFRESH');
  expect(await box.load()).toBeUndefined();
  expect(await box.timer()).toBeUndefined();
  expect(posts).toHaveLength(1);
  expect((await connect(env)()).state.task.entities.t.timeSpent).toBe(51250);
});

test('43: unsent task requires explicit same-result rebase after REPAIR, preserving both IDs', async ({
  onTestFinished,
}) => {
  const { env, box, posts, rows, snapshot } = await journal(onTestFinished);
  const first = connect(env);
  const base = await first();
  await runFlow(first, base, 'prepare_task', {
    projectId: 'INBOX_PROJECT', title: 'Prepared', expectedSeq: 1,
  }, true);
  const pending = (await first.pending())!;
  const original = (await box.load())!;
  const repair = await snapshot(base.state);
  const restart = connect(env);
  const changed = structuredClone(base.state);
  changed.task.entities.t.title = 'Another state';
  const payload = repair.payload;
  repair.payload = await encrypt(JSON.stringify(changed), env.SP_ENCRYPTION_PASSWORD);
  const head = (await restart.pending())!;
  const wrong = await restart();
  await expect(head.resume(wrong)).rejects.toThrow('OUTBOX');
  await expect(head.rebaseTask(wrong)).rejects.toThrow('CONFLICT');
  expect(await box.load()).toEqual(original);
  repair.payload = payload;
  const fresh = await restart();
  const operationId = pending.id;
  await runFlow(restart, fresh, 'rebase_prepared_task', { operationId, expectedSeq: fresh.seq }, true);
  expect(posts).toHaveLength(0);
  const updated = (await box.load())!;
  expect(updated.value.root).toBe(repair.id);
  expect(JSON.parse(updated.value.body).ops[0].payload).toBe(JSON.parse(original.value.body).ops[0].payload);
  await expect(head.resume(fresh)).rejects.toThrow('OUTBOX');
  const result = await runFlow(restart, fresh, 'sync_push', { operationId }, true);
  expect(rows[2].op).toMatchObject({
    id: operationId, entityId: pending.entityId, vectorClock: { lab: 2, [env.SP_CLIENT_ID]: 1 },
  });
  expect(result.next.state.task.entities[pending.entityId!].title).toBe('Prepared');
  expect(await box.load()).toBeUndefined();
  expect(posts).toHaveLength(1);
});

test('task batches confirm each item in request order and delete only their own tasks', async ({ onTestFinished }) => {
  const { env, rows, posts, box } = await journal(onTestFinished);
  const writer = connect({ ...env, SP_EXCLUSIVE_WRITER: 'true' });
  const base = await writer();
  let current = base;
  async function batch(name: Parameters<typeof runFlow>[2], items: object[]) {
    const result = await runFlow(writer, current, name, { expectedSeq: current.seq, items }, true);
    const receipts = rows.slice(current.seq).map(({ op }) => ({
      id: op.entityId!, operationId: op.id, status: 'confirmed',
    }));
    expect(receipts).toHaveLength(items.length);
    expect(result.data).toEqual({ status: 'confirmed', results: receipts });
    expect(result.next.seq).toBe(current.seq + items.length);
    current = result.next;
    return receipts.map(({ id }) => id);
  }
  const projectId = 'INBOX_PROJECT';
  const [a, b] = await batch('batch_create_tasks', [{ projectId, title: 'A' }, { projectId, title: 'B' }]);
  expect(current.state.project.entities[projectId].taskIds).toEqual([b, a, 't']);
  expect(current.state.task.entities).toMatchObject({
    [a]: { title: 'A', projectId, isDone: false }, [b]: { title: 'B', projectId, isDone: false },
  });
  const edited = [{ id: b, title: 'Second' }, { id: a, title: 'First' }];
  expect(await batch('batch_update_tasks', edited)).toEqual([b, a]);
  for (const item of edited) expect(current.state.task.entities[item.id]).toMatchObject({ ...item, isDone: false });
  expect(await batch('batch_complete_tasks', [{ id: a }, { id: b }])).toEqual([a, b]);
  for (const item of edited) {
    expect(current.state.task.entities[item.id]).toMatchObject({ ...item, isDone: true, doneOn: expect.any(Number) });
  }
  await expect(runFlow(writer, current, 'batch_delete_tasks', {
    expectedSeq: current.seq, items: [edited[0], { id: a, title: 'A' }],
  }, true)).rejects.toThrow('FORBIDDEN');
  expect(posts).toHaveLength(6);
  expect(await batch('batch_delete_tasks', edited)).toEqual([b, a]);
  expect(posts).toHaveLength(8);
  expect(await box.load()).toBeUndefined();
  const cold = await connect(env)();
  expect(cold.state.task).toEqual(base.state.task);
  expect(cold.state.project).toEqual(base.state.project);
});

test('batch tree copy binds child edits to confirmed IDs and preserves order on replay', async ({onTestFinished}) => {
  const {env,posts} = await journal(onTestFinished);
  const writer = connect(env);
  let current = await writer();
  const projectId = 'INBOX_PROJECT';
  const command = async (name: keyof typeof commands, input: object) => {
    const r = await execute(writer,current,name,{expectedSeq:current.seq,...input},false);
    current = r.next;
    return String(r.data.id);
  };
  const parentId = await command('create_task',{projectId,title:'Template'});
  const id = await command('create_subtask',{parentId,title:'First'});
  await command('create_subtask',{parentId,title:'Second'});
  const tagId = current.state.task.entities.t.tagIds[0];
  await command('add_tag_to_task',{id,tagId});
  const edit = await runFlow(writer,current,'batch_update_tasks',{expectedSeq:current.seq,
    items:[{id,notes:'Keep',timeEstimate:60000,priority:2}]},false);
  current = edit.next;
  const target = await command('create_project',{title:'Destination'});
  const input = {batchId:randomUUID(),expectedSeq:current.seq,items:[{sourceId:parentId,projectId:target,includeSubtasks:true,copyTags:true}]};
  const count = posts.length;
  await expect(runFlow(writer,current,'batch_create_tasks',{expectedSeq:current.seq,items:input.items},false))
    .rejects.toThrow('INVALID_PARAMS');
  const preview = await runFlow(writer,current,'batch_create_tasks',{...input,dryRun:true},false);
  expect(preview.data).toMatchObject({count:5});
  expect(posts).toHaveLength(count);
  const copy = await runFlow(writer,current,'batch_create_tasks',input,false);
  current = copy.next;
  await expect(runFlow(writer,current,'batch_create_tasks',input,false)).rejects.toThrow('CONFLICT');
  const root = current.state.project.entities[target].taskIds![0];
  const children = current.state.task.entities[root].subTaskIds!;
  expect(children.map(k=>current.state.task.entities[k].title)).toEqual(['First','Second']);
  expect(current.state.task.entities[children[0]]).toMatchObject({parentId:root,notes:'Keep',timeEstimate:60000,tagIds:[tagId],timeSpent:0});
  expect(current.state.task.entities[root].timeEstimate).toBe(60000);
  const limited = connect({...env,SP_TOOL_PROFILE:'custom',SP_TOOL_GROUPS:'tasks'});
  await expect(runFlow(limited,await limited(),'batch_create_tasks',{...input,expectedSeq:current.seq},false))
    .rejects.toThrow('FORBIDDEN');
  for (const reopen of [false,true]) {
    const r = await runFlow(writer,current,'batch_complete_tasks',{expectedSeq:current.seq,
      items:[{id:root}],includeSubtasks:true,reopen},false);
    current = r.next;
    for (const k of [root,...children]) expect(current.state.task.entities[k].isDone).toBe(!reopen);
  }
  const cold = (await connect(env)()).state;
  expect(cold.task.entities[root]).toMatchObject({subTaskIds:children,timeEstimate:60000,isDone:false});
  expect(cold.task.entities[children[0]]).toMatchObject({parentId:root,notes:'Keep',timeEstimate:60000,tagIds:[tagId],isDone:false});
});

test('batch copy reconciles a lost tag ACK without creating a second copy', async ({onTestFinished}) => {
  const {env,posts,rows,fault,box} = await journal(onTestFinished);
  const writer = connect(env);
  const base = await writer();
  const projectId = 'INBOX_PROJECT';
  const input = {batchId:randomUUID(),expectedSeq:base.seq,items:[{projectId,sourceId:'t',copyTags:true},{projectId,title:'Tail'}]};
  fault.beforeAck = () => { if (posts.length === 2) fault.loseReply = true; };
  const r = await runFlow(writer,base,'batch_create_tasks',input,false);
  const id = rows[1].op.entityId!;
  expect(r.data).toMatchObject({status:'partial',results:[{id,status:'confirmed'}],failedIndex:1,unattempted:1});
  expect(posts).toHaveLength(2);
  fault.offline = fault.loseReply = false;
  const retry = connect(env);
  const view = await retry();
  const resume = {...input,expectedSeq:view.seq};
  await expect(runFlow(retry,view,'batch_create_tasks',{...resume,items:[{projectId,title:'Other'}]},false))
    .rejects.toThrow('CONFLICT');
  const {next,data} = await runFlow(retry,view,'batch_create_tasks',resume,false);
  expect(data).toMatchObject({batchId:input.batchId,status:'confirmed',
    steps:[{itemIndex:0,action:'create_task'},{itemIndex:0,action:'add_tag_to_task'},{itemIndex:1,action:'create_task'}],
    results:[{id},{id,operationId:rows[2].op.id},{id:rows[3].op.entityId}]});
  expect(await box.load()).toBeUndefined();
  expect(next.state.task.entities[id].tagIds).toEqual(base.state.task.entities.t.tagIds);
  expect(next.state.project.entities[projectId].taskIds).toEqual([rows[3].op.entityId,id,'t']);
  await expect(runFlow(retry,next,'batch_create_tasks',input,false)).rejects.toThrow('CONFLICT');
  const again = connect(env);
  expect((await runFlow(again,await again(),'batch_create_tasks',{...input,expectedSeq:next.seq},false)).data).toEqual(data);
  expect(posts).toHaveLength(3);
});

test('a resumed child edit uses the already confirmed root and child IDs', async ({onTestFinished})=>{
  const {env,posts,fault,rows} = await journal(onTestFinished);
  const writer = connect(env);
  const projectId = 'INBOX_PROJECT';
  const root = await execute(writer,await writer(),'create_task',{projectId,title:'Template',expectedSeq:1},false);
  const child = await execute(writer,root.next,'create_subtask',{parentId:root.data.id,title:'Child',expectedSeq:2},false);
  const source = await execute(writer,child.next,'update_task',{id:child.data.id,notes:'Retained',expectedSeq:3},false);
  const args = {batchId:randomUUID(),items:[{sourceId:root.data.id,projectId,includeSubtasks:true}]};
  fault.beforeAck = ()=>{ if (posts.length===5) fault.loseReply=true; };
  const partial = await runFlow(writer,source.next,'batch_create_tasks',{...args,expectedSeq:4},false);
  expect(partial.data).toMatchObject({status:'partial',failedIndex:1,unattempted:1});
  fault.offline=fault.loseReply=false;
  const restart = connect(env);
  const {next} = await runFlow(restart,await restart(),'batch_create_tasks',{...args,expectedSeq:6},false);
  const parentId = rows[4].op.entityId!;
  const id = rows[5].op.entityId!;
  expect(next.state.task.entities[parentId].subTaskIds).toEqual([id]);
  expect(next.state.task.entities[id]).toMatchObject({parentId,notes:'Retained'});
  expect(posts).toHaveLength(6);
});

test('a lost first create resumes with its original ID, even across a separate sync_push', async ({onTestFinished})=>{
  const {env,posts,rows,fault} = await journal(onTestFinished);
  const writer = connect(env);
  const input = {batchId:randomUUID(),expectedSeq:1,items:['First','Second'].map(title=>({title,projectId:'INBOX_PROJECT'}))};
  fault.loseReply=true;
  const partial = await runFlow(writer,await writer(),'batch_create_tasks',input,false);
  expect(partial.data).toMatchObject({status:'partial',failedIndex:0,results:[],unattempted:1,
    steps:[{itemIndex:0,status:'unconfirmed'},{itemIndex:1,status:'unattempted'}]});
  fault.offline=fault.loseReply=false;
  const recovery = connect(env);
  await runFlow(recovery,await recovery(),'sync_push',{operationId:rows[1].op.id},false);
  const retry = connect(env);
  const r = await runFlow(retry,await retry(),'batch_create_tasks',{...input,expectedSeq:2},false);
  expect(r.data).toMatchObject({status:'confirmed',results:[{id:rows[1].op.entityId},{id:rows[2].op.entityId}]});
  expect(posts).toHaveLength(2);
});

test('a resumed batch stops after an unrelated journal change', async ({onTestFinished})=>{
  const {env,posts,rows,fault} = await journal(onTestFinished);
  const writer = connect(env);
  const input = {batchId:randomUUID(),expectedSeq:1,items:['First','Second'].map(title=>({title,projectId:'INBOX_PROJECT'}))};
  fault.loseReply=true;
  await runFlow(writer,await writer(),'batch_create_tasks',input,false);
  fault.offline=fault.loseReply=false;
  const recovery = connect(env);
  const {next} = await runFlow(recovery,await recovery(),'sync_push',{operationId:rows[1].op.id},false);
  const other = await execute(recovery,next,'update_task',{id:'t',title:'Unrelated',expectedSeq:2},false);
  await expect(runFlow(recovery,other.next,'batch_create_tasks',{...input,expectedSeq:3},false)).rejects.toThrow('CONFLICT');
  expect(posts).toHaveLength(2);
});

test('batch plans, tags and moves use the underlying profile and validate all steps before sending', async ({onTestFinished}) => {
  const {env,posts,snapshot} = await journal(onTestFinished);
  const initial = schema.parse(fixture());
  initial.tag.ids.push('TODAY');
  initial.tag.entities.TODAY = {id:'TODAY',title:'Today',taskIds:[]};
  await snapshot(initial);
  const writer = connect(env);
  const start = await writer();
  const projectId = 'INBOX_PROJECT';
  const project = await execute(writer,start,'create_project',{expectedSeq:start.seq,title:'Target'},false);
  const base = (await runFlow(writer,project.next,'batch_create_tasks',{expectedSeq:project.next.seq,
    items:['A','B','C'].map(title=>({projectId,title}))},false)).next;
  const [a,b,c] = base.state.project.entities[projectId].taskIds!;
  const tagId = base.state.task.entities.t.tagIds[0];
  const items = [{id:a,targetProjectId:project.data.id},{id:b,addTagId:tagId},{id:c,date:'2099-12-01'}];
  const restricted = connect({...env,SP_TOOL_PROFILE:'custom',SP_TOOL_GROUPS:'tasks'});
  const count = posts.length;
  for (const dryRun of [false,true]) await expect(runFlow(restricted,base,'batch_update_tasks',
    {expectedSeq:base.seq,items,dryRun},false)).rejects.toThrow('FORBIDDEN');
  await expect(runFlow(writer,base,'batch_create_tasks',{expectedSeq:base.seq,
    items:Array(11).fill({projectId,sourceId:'t',copyTags:true})},false)).rejects.toThrow('RESULT_LIMIT');
  expect(posts).toHaveLength(count);
  const r = await runFlow(writer,base,'batch_update_tasks',{expectedSeq:base.seq,items},false);
  expect(r.data).toMatchObject({status:'confirmed'});
  const cold = await connect(env)();
  expect(cold.state.task.entities[a].projectId).toBe(project.data.id);
  expect(cold.state.tag.entities[tagId].taskIds).toContain(b);
  expect(cold.state.planner).toMatchObject({days:{'2099-12-01':[c]}});
  const removed = await runFlow(writer,r.next,'batch_update_tasks',{expectedSeq:cold.seq,
    items:[{id:b,removeTagId:tagId}]},false);
  expect(removed.next.state.tag.entities[tagId].taskIds).not.toContain(b);
});

test('bulk archive confirms one operation and replays all roots without shared writer access', async ({onTestFinished}) => {
  const {env,posts} = await journal(onTestFinished);
  const writer = connect({...env,SP_EXCLUSIVE_WRITER:'true'});
  const start = await writer();
  const projectId = 'INBOX_PROJECT';
  const created = await runFlow(writer,start,'batch_create_tasks',{expectedSeq:start.seq,
    items:['A','B'].map(title=>({projectId,title}))},false);
  const [a,b] = created.next.state.project.entities[projectId].taskIds!;
  const {next:base} = await runFlow(writer,created.next,'batch_complete_tasks',
    {expectedSeq:created.next.seq,items:[{id:a},{id:b}]},false);
  const args = {expectedSeq:base.seq,id:a,additionalIds:[b]};
  const shared = connect(env);
  const view = await shared();
  const preview = await execute(shared,view,'archive_task',{...args,dryRun:true},true);
  expect(preview.data).toMatchObject({affectedIds:[a,b],sessionDays:[],timeSpent:0});
  await expect(execute(shared,view,'archive_task',args,true)).rejects.toThrow('EXCLUSIVE_REQUIRED');
  await execute(writer,base,'archive_task',args,true);
  expect(posts).toHaveLength(5);
  const cold = await shared();
  for (const id of [a,b]) {
    expect(cold.state.task.entities[id]).toBeUndefined();
    expect(cold.state.archiveYoung!.task.entities[id].isDone).toBe(true);
  }
});

test('batch preflight rejects a bad second item before sending the valid first one', async ({ onTestFinished }) => {
  const { env, posts, box } = await journal(onTestFinished);
  const writer = connect(env);
  const base = await writer();
  for (const [name, items, code] of [
    ['batch_create_tasks', [{ projectId: 'INBOX_PROJECT', title: 'New' }, { projectId: 'missing', title: 'Lost' }], 'REFERENCE'],
    ['batch_update_tasks', [{ id: 't', title: 'First' }, { id: 't', title: 'Again' }], 'INVALID_PARAMS'],
    ['batch_complete_tasks', [{ id: 't' }, { id: 'a' }], 'NOT_FOUND'],
  ] as const) {
    await expect(runFlow(writer, base, name, { expectedSeq: base.seq, items }, true)).rejects.toThrow(code);
    expect(await box.load()).toBeUndefined();
    expect(posts).toHaveLength(0);
  }
  expect((await connect(env)()).state).toEqual(base.state);
});

test('batch rename and completion reject parents before preview or sending any leaf', async ({ onTestFinished }) => {
  const { env, posts, box, snapshot } = await journal(onTestFinished);
  const state = schema.parse(fixture());
  state.project.entities.INBOX_PROJECT.backlogTaskIds = [];
  state.task.entities.t.subTaskIds = ['b'];
  Object.assign(state.task.entities.b, {parentId:'t',isDone:true,doneOn:100});
  await snapshot(state);
  const writer = connect(env);
  const base = await writer();
  for (const dryRun of [true,false]) {
    for (const name of ['batch_update_tasks','batch_complete_tasks'] as const) {
      const item = name === 'batch_update_tasks' ? {id:'t',title:'New'} : {id:'t'};
      await expect(runFlow(writer, base, name, { expectedSeq:base.seq, items:[item], dryRun }, true))
        .rejects.toThrow('UNSUPPORTED');
    }
  }
  expect(posts).toHaveLength(0);
  expect(await box.load()).toBeUndefined();
  expect((await connect(env)()).state).toEqual(base.state);
});

test('duplicate_task copies notes and estimate but never time, links, schedule or a task tree', async ({ onTestFinished }) => {
  const { env, posts, rows, snapshot } = await journal(onTestFinished);
  const source = schema.parse(fixture());
  Object.assign(source.task.entities.t, {
    notes: 'Keep', timeEstimate: 300000, attachments: [{ id: 'link', type: 'LINK', path: 'https://example.test' }],
  });
  await snapshot(source);
  const writer = connect(env);
  const base = await writer();
  const input = { ...extendedExamples.duplicate_task, expectedSeq: base.seq };
  const copy = await runFlow(writer, base, 'duplicate_task', input, true);
  const { id: operationId, entityId: id } = rows[2].op;
  expect(copy.data).toEqual({ status: 'confirmed', id, operationId });
  const { state } = await connect(env)();
  expect(state.task.entities[id!]).toMatchObject({
    title: 'Copy', notes: 'Keep', timeEstimate: 300000, projectId: 'INBOX_PROJECT',
    isDone: false, timeSpent: 0, tagIds: [], attachments: [], subTaskIds: [],
  });
  expect(state.task.entities[id!].timeSpentOnDay).toEqual({});
  expect(state.task.entities[id!].dueDay).toBeUndefined();
  expect(state.project.entities.INBOX_PROJECT.taskIds).toEqual([id, 't']);
  expect(state.task.entities.t).toEqual(source.task.entities.t);
  expect(state.tag).toEqual(source.tag);
  expect(state.planner).toEqual(source.planner);
  const parent = await execute(writer, copy.next, 'create_task', {
    expectedSeq: copy.next.seq, projectId: 'INBOX_PROJECT', title: 'Parent',
  }, true);
  const child = await execute(writer, parent.next, 'create_subtask', {
    expectedSeq: parent.next.seq, parentId: parent.data.id, title: 'Child',
  }, true);
  for (const id of [parent.data.id, child.data.id]) {
    await expect(runFlow(writer, child.next, 'duplicate_task', { id, expectedSeq: child.next.seq }, true))
      .rejects.toThrow('UNSUPPORTED');
  }
  expect(posts).toHaveLength(3);
  expect(await writer.pending()).toBeUndefined();
});

test('sync_now only sends the identified prepared task after resolving a peer conflict', async ({ onTestFinished }) => {
  const { env, posts, box } = await journal(onTestFinished);
  const writer = connect(env);
  const base = await writer();
  const input = extendedExamples.prepare_task;
  await runFlow(writer, base, 'prepare_task', input, true);
  const { id: operationId, entityId: id } = (await writer.pending())!;
  const original = await box.load();
  await expect(runFlow(writer, base, 'prepare_task', { ...input, title: 'Replacement' }, true))
    .rejects.toThrow('PENDING');
  const head = { command: 'create_task', operationId, expectedSeq: 1, prepared: true };
  expect((await runFlow(writer, base, 'sync_now', {}, true)).data)
    .toEqual({ total: 1, items: [{ ...head, status: 'pending' }] });
  expect((await runFlow(writer, base, 'get_sync_conflicts', {}, true)).data).toEqual({ total: 0, items: [] });
  expect(posts).toHaveLength(0);
  const peer = connect({ ...env, SP_CLIENT_ID: randomUUID() });
  await execute(peer, await peer(), 'update_task', { id: 't', title: 'Peer', expectedSeq: 1 }, true);
  const fresh = await writer(base);
  expect((await runFlow(writer, fresh, 'get_sync_conflicts', {}, true)).data)
    .toEqual({ total: 1, items: [{ ...head, status: 'conflict' }] });
  await expect(runFlow(writer, fresh, 'sync_now', { operationId }, true)).rejects.toThrow('CONFLICT');
  expect(await box.load()).toEqual(original);
  await runFlow(writer, fresh, 'rebase_prepared_task', { operationId, expectedSeq: fresh.seq }, true);
  expect((await runFlow(writer, fresh, 'get_sync_conflicts', {}, true)).data).toEqual({ total: 0, items: [] });
  expect(posts).toHaveLength(1);
  const sent = await runFlow(writer, fresh, 'sync_now', { operationId }, true);
  expect(sent.data).toEqual({ status: 'confirmed', operationId, id });
  expect(await box.load()).toBeUndefined();
  await expect(runFlow(writer, sent.next, 'sync_now', { operationId }, true)).rejects.toThrow('NOT_FOUND');
  expect(posts).toHaveLength(2);
  const cold = await connect(env)();
  expect(cold.state.project.entities.INBOX_PROJECT.taskIds).toEqual([id, 't']);
  expect(cold.state.task.entities).toMatchObject({ [id!]: { title: input.title }, t: { title: 'Peer' } });
});

test('queue diagnostics reject an unreadable saved request instead of reporting an empty queue', async ({ onTestFinished }) => {
  const { env, box, posts } = await journal(onTestFinished);
  const writer = connect(env);
  const base = await writer();
  await runFlow(writer, base, 'prepare_task', extendedExamples.prepare_task, true);
  const saved = (await box.load())!;
  const sealed = await box.replace(saved.sealed, { ...saved.value, body: '{}' });
  for (const name of ['get_pending_operations', 'get_sync_conflicts'] as const) {
    await expect(runFlow(writer, base, name, {}, true)).rejects.toThrow('OUTBOX');
    expect(box.isCurrent(sealed)).toBe(true);
  }
  expect(posts).toHaveLength(0);
});

test('an active timer survives a competing start and stale cancellation; foreign timers stay private', async ({ onTestFinished }) => {
  const { env, box, posts } = await journal(onTestFinished);
  const writer = connect(env);
  const base = await writer();
  const started = await runFlow(writer, base, 'start_timer', extendedExamples.start_timer, true);
  const active = (await box.timer())!;
  await expect(runFlow(writer, base, 'start_timer', { id: 'b', expectedSeq: 1 }, true)).rejects.toThrow('CONFLICT');
  await expect(runFlow(writer, base, 'cancel_timer', extendedExamples.cancel_timer, true)).rejects.toThrow('NOT_FOUND');
  expect(await box.timer()).toEqual(active);
  expect((await runFlow(writer, base, 'get_active_timer', {}, true)).data).toEqual({ timer: started.data });
  await runFlow(writer, base, 'cancel_timer', { expectedSeq: 1, sessionId: active.value.sessionId }, true);
  const foreign = connect({ ...env, SP_SYNC_TOKEN: randomUUID() });
  await foreign.start!(active.value);
  await expect(runFlow(writer, base, 'get_active_timer', {}, true)).rejects.toThrow('OUTBOX');
  expect((await foreign.timer!())?.value).toEqual(active.value);
  expect(posts).toHaveLength(0);
  expect(await box.load()).toBeUndefined();
});
