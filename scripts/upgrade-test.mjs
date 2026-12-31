import { transformSync } from 'esbuild';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer, request } from 'node:http';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fixture } from '../test/examples.ts';
import { openReader } from './mcp.mjs';

// Resolve the vendored fixture producer's extensionless TypeScript imports.
const hooks = registerHooks({ load(url, context, next) {
  if (!url.includes('/vendor/') || !url.endsWith('.ts')) return next(url, context);
  return { shortCircuit: true, format: 'module', source: transformSync(readFileSync(new URL(url)), { loader: 'ts' }).code };
}, resolve(specifier, context, next) {
  return next(specifier.startsWith('.') && context.parentURL?.includes('/vendor/') && !specifier.endsWith('.ts')
    ? specifier + '.ts' : specifier, context);
} });
const { encrypt } = await import('../vendor/encryption.ts');
hooks.deregister();
const lab = 'http://127.0.0.1:19876';
const args = process.argv.slice(2);
const routes = new Map([
  ['alpha-beta', ['0.1.0-alpha.3', '1.0.0-beta.1']],
  ['beta-rc', ['1.0.0-beta.1', '1.0.0-rc.1']],
  ['rc-stable', ['1.0.0-rc.1', '1.0.0']],
  ['alpha-stable', ['0.1.0-alpha.3', '1.0.0']],
]);
const route = args[0] === '--route' ? args.splice(0, 2)[1] : 'alpha-beta';
assert(routes.has(route), 'Unknown migration route');
const [from, to] = routes.get(route);
const [mode, hours, ...extra] = args;
assert(!extra.length && (mode === '--soak' ? ['smoke', '24', '72'].includes(hours) :
  hours === undefined && [undefined, '--lost-response', '--crash-prepared', '--crash-after-accept',
    '--rollback', '--stale-backup'].includes(mode)),
  'Invalid migration test arguments');
const crashAfterAccept = mode === '--crash-after-accept';
const dropReply = mode === '--lost-response' || crashAfterAccept;
const root = mkdtempSync(resolve(tmpdir(), 'upgrade-'));
const password = randomUUID(), clientId = randomUUID();
const posts = [];
let crashWriter;
let offline = false;
const proxy = createServer((req, res) => {
  if (offline) return res.destroy();
  if (req.method === 'POST') posts.push(req.url.split('?')[0]);
  const upstream = request(lab + req.url, { method: req.method, headers: { ...req.headers, host: '127.0.0.1:19876' } }, response => {
    if (dropReply && posts.length === 1 && req.method === 'POST' && response.statusCode === 200) {
      offline = true;
      response.resume();
      if (crashAfterAccept) crashWriter();
      return res.destroy();
    }
    res.writeHead(response.statusCode, response.headers);
    response.pipe(res);
  });
  upstream.on('error', () => res.destroy());
  req.pipe(upstream);
});
const packageName = version => version === '1.0.0' ? 'sp-toolkit-mcp' : 'supersync-mcp';
function install(version) {
  const dir = resolve(root, version), file = resolve(`${packageName(version)}-${version}.tgz`);
  execFileSync('npm', ['install', '--prefix', dir, '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline', file], {
    env: { ...process.env, NODE_TLS_REJECT_UNAUTHORIZED: '1', npm_config_strict_ssl: 'true' }, stdio: 'inherit',
  });
  assert.equal(JSON.parse(readFileSync(resolve(dir, 'node_modules', packageName(version), 'package.json'))).version, version);
  console.log(version, createHash('sha256').update(readFileSync(file)).digest('hex'));
  return resolve(dir, 'node_modules/.bin', packageName(version));
}
async function seed(path, body, token) {
  const response = await fetch(`${lab}/api/${path}`, { method: 'POST', redirect: 'error',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify(body) });
  assert.ok(response.ok, `${path}: ${response.status}`);
  return response.json();
}
try {
  for (const version of [from, to]) {
    assert(statSync(resolve(`${packageName(version)}-${version}.tgz`), { throwIfNoEntry: false })?.isFile(),
      `Missing local package: ${version}`);
  }
  const source = install(from), target = install(to);
  const state = fixture();
  state.tag.ids.push('TODAY');
  state.tag.entities.TODAY = { id: 'TODAY', title: 'Today', taskIds: [] };
  const { token } = await seed('test/create-user', { email: `${randomUUID()}@example.org`, password: randomUUID() });
  assert.ok(token);
  await seed('sync/snapshot', { clientId: 'lab', schemaVersion: 4, isPayloadEncrypted: true,
    reason: 'initial', vectorClock: { lab: 1 }, state: await encrypt(JSON.stringify(state), password) }, token);
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  // openReader passes HOME through the SDK's stdio environment whitelist.
  process.env.HOME = root;
  async function run(entry, check, device = clientId) {
    const client = await openReader(`http://127.0.0.1:${proxy.address().port}`, token, password, entry, device);
    try {
      await check(async (name, seq, args = {}) => {
        const result = await client.callTool({ name, arguments: args });
        assert.ok(!result.isError, `${name}: ${result.structuredContent?.error?.code}`);
        if (Array.isArray(seq)) assert(seq.includes(result.structuredContent.seq), name);
        else assert.equal(result.structuredContent.seq, seq, name);
        return result.structuredContent.data;
      }, client);
    } finally { await client.close(); }
  }
  const title = `upgrade-${randomUUID()}`;
  let timer, queued, duration;
  await run(source, async (call, client) => {
    timer = await call('start_timer', 1, { id: 't', expectedSeq: 1 });
    assert.ok(timer.sessionId);
    queued = await call('prepare_task', 1, { title, projectId: 'INBOX_PROJECT', expectedSeq: 1 });
    assert.ok(queued.operationId && queued.id);
    if (crashAfterAccept || mode === '--crash-prepared') {
      const pid = client.transport.pid;
      assert(Number.isSafeInteger(pid) && pid > 1);
      const closed = new Promise(resolve => { client.onclose = resolve; });
      crashWriter = () => {
        assert.equal(client.transport.pid, pid);
        process.kill(pid, 'SIGKILL');
      };
      if (crashAfterAccept) {
        await assert.rejects(client.callTool({ name: 'sync_now', arguments: { operationId: queued.operationId } }),
          { code: -32000 });
        assert(offline);
      } else crashWriter();
      await closed;
      crashWriter = undefined;
      console.log('WRITER_KILLED', mode);
      return;
    }
    if (dropReply) {
      const result = await client.callTool({ name: 'sync_now', arguments: { operationId: queued.operationId } });
      assert.equal(result.isError, true);
      assert(offline);
      assert.deepEqual(posts, ['/api/sync/ops']);
    }
  });
  offline = false;
  const stateDir = resolve(root, '.local/state/supersync-mcp');
  const staleBackup = mode === '--stale-backup';
  if (mode === '--rollback' || staleBackup) {
    const backup = resolve(root, 'source-backup');
    cpSync(stateDir, backup, { recursive: true, errorOnExist: true, force: false });
    await run(target, async call => {
      assert.equal((await call('get_pending_operations', 1)).items[0].operationId, queued.operationId);
      assert.deepEqual((await call('get_active_timer', 1)).timer, timer);
      if (staleBackup) {
        const sent = await call('sync_push', 2, { operationId: queued.operationId });
        assert.equal(sent.operationId, queued.operationId);
        assert.equal(sent.id, queued.id);
        assert.equal((await call('get_pending_operations', 2)).total, 0);
      }
    });
    assert.equal(posts.length, Number(staleBackup));
    renameSync(stateDir, resolve(root, 'target-state'));
    cpSync(backup, stateDir, { recursive: true, errorOnExist: true, force: false });
    if (!staleBackup) await run(source, async call => {
      const pending = await call('get_pending_operations', 1);
      assert.equal(pending.total, 1);
      assert.equal(pending.items[0].operationId, queued.operationId);
      assert.deepEqual((await call('get_active_timer', 1)).timer, timer);
    });
    assert.equal(posts.length, Number(staleBackup));
    if (!staleBackup) console.log('ROLLBACK_BEFORE_WRITE_OK');
  }
  const restoreStart = performance.now();
  await run(target, async call => {
    const observed = dropReply || staleBackup;
    const seq = observed ? 2 : 1;
    const pending = await call('get_pending_operations', seq);
    assert.equal(pending.total, 1);
    assert.equal(pending.items[0].operationId, queued.operationId);
    assert.equal(pending.items[0].status, observed ? 'observed' : 'pending');
    assert.deepEqual((await call('get_active_timer', seq)).timer, timer);
    console.log('RECOVERY', JSON.stringify({
      startupAndRecoveryMs: Math.round(performance.now() - restoreStart),
      sqliteBytes: statSync(resolve(stateDir, 'pending.sqlite')).size,
    }));
    assert.deepEqual(posts, observed ? ['/api/sync/ops'] : []);
    const sent = await call('sync_now', 2, { operationId: queued.operationId });
    assert.equal(sent.status, 'confirmed');
    assert.equal(sent.id, queued.id);
    assert.equal(sent.operationId, queued.operationId);
    assert.deepEqual(posts, ['/api/sync/ops']);
    await delay(1000);
    const stopped = await call('stop_timer', 3, { sessionId: timer.sessionId, expectedSeq: 2 });
    assert.equal(stopped.sessionId, timer.sessionId);
    duration = stopped.duration;
    assert.ok(duration > 0);
  });
  await run(target, async call => {
    assert.deepEqual(posts, ['/api/sync/ops', '/api/sync/ops']);
    await call('sync_now', 3);
    assert.equal((await call('get_pending_operations', 3)).total, 0);
    assert.equal((await call('get_active_timer', 3)).timer, null);
    assert.equal((await call('get_task', 3, { id: queued.id })).title, title);
    assert.equal((await call('get_task', 3, { id: 't' })).timeSpent, state.task.entities.t.timeSpent + duration);
  });
  assert.deepEqual(posts, ['/api/sync/ops', '/api/sync/ops']);
  if (staleBackup) {
    renameSync(stateDir, resolve(root, 'settled-state'));
    cpSync(resolve(root, 'source-backup'), stateDir, { recursive: true, errorOnExist: true, force: false });
    try {
      await run(target, async (call, client) => {
        const observed = await client.callTool({ name: 'sync_push', arguments: { operationId: queued.operationId } });
        assert.equal(observed.structuredContent?.error?.code, 'APPLIED_REFRESH');
        assert.equal(observed.structuredContent?.data?.operationId, queued.operationId);
        const restored = await call('get_active_timer', 3);
        const task = await call('get_task', 3, { id: 't' });
        assert.equal(task.timeSpent, state.task.entities.t.timeSpent + duration);
        assert.deepEqual(restored.timer, { ...timer, detached: true });
        const denied = await client.callTool({ name: 'stop_timer',
          arguments: { sessionId: timer.sessionId, expectedSeq: 3 } });
        assert.equal(denied.structuredContent?.error?.code, 'OUTBOX');
        assert.equal((await call('get_pending_operations', 3)).total, 0);
        console.log('STALE_TIMER_STOP_BLOCKED');
      });
      assert.equal(posts.length, 2);
    } finally {
      renameSync(stateDir, resolve(root, 'stale-state'));
      renameSync(resolve(root, 'settled-state'), stateDir);
    }
  }
  console.log('PASS seq 1 → 2 → 3 → 3; POST: create=1 stop=1 restart=0');
  if (mode === '--soak') {
    const smoke = hours === 'smoke';
    const start = performance.now();
    const until = start + (smoke ? 6000 : Number(hours) * 3600000);
    const peer = randomUUID();
    let seq = 3;
    do {
      await run(target, (writer, first) => run(target, async (reader, second) => {
        const restartAt = Math.min(until, performance.now() + (smoke ? 1500 : 3600000));
        do {
          const current = seq;
          const title = `cycle-${current}`;
          const id = queued.id;
          const [write, read] = current % 2 ? [writer, reader] : [reader, writer];
          await Promise.all([
            write('update_task', current + 1, { id, title, expectedSeq: current }),
            read('get_task', [current, current + 1], { id }),
          ]);
          seq++;
          assert.equal((await read('get_task', seq, { id })).title, title);
          assert.equal((await write('get_pending_operations', seq)).total, 0);
          assert.equal(posts.length, seq - 1);
          if (smoke || seq % 20 === 0) {
            const rssKiB = [first, second].map(client => {
              const status = readFileSync(`/proc/${client.transport.pid}/status`, 'utf8');
              const rss = Number(/^VmRSS:\s+(\d+)/m.exec(status)?.[1]);
              assert(rss > 0);
              return rss;
            });
            console.log('SOAK', JSON.stringify({
              elapsedSeconds: Math.floor((performance.now() - start) / 1000), seq, rssKiB,
              sqliteBytes: statSync(resolve(stateDir, 'pending.sqlite')).size,
            }));
          }
          await delay(smoke ? 200 : 30000);
        } while (performance.now() < restartAt);
      }, peer));
    } while (performance.now() < until);
    await run(target, async call => {
      assert.equal((await call('get_task', seq, { id: queued.id })).title, `cycle-${seq - 1}`);
      assert.equal((await call('validate_state', seq)).valid, true);
    });
    console.log('SOAK_PASS', hours, seq, performance.now() - start);
  }
} finally {
  proxy.close();
  rmSync(root, { recursive: true, force: true });
}
