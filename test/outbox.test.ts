import { execFile } from 'node:child_process';
import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { buildSync } from 'esbuild';
import { expect, test } from 'vitest';
import { defaultStateDir, outbox } from '../src/outbox';

test('reuse legacy state without silently choosing between two queues', () => {
  const home = mkdtempSync(join(tmpdir(), 'state-'));
  try {
    const current = join(home, '.local/state/sp-toolkit-mcp');
    const legacy = join(home, '.local/state/supersync-mcp');
    expect(defaultStateDir(home)).toBe(current);
    mkdirSync(legacy, { recursive: true });
    expect(defaultStateDir(home)).toBe(legacy);
    mkdirSync(current);
    expect(() => defaultStateDir(home)).toThrow('CONFIG');
  } finally {
    rmSync(home, { recursive: true });
  }
});

const origin = 'https://synthetic.invalid/api/sync/ops';
test('a stopped timer and its pending operation settle atomically across restarts', async ({
  onTestFinished,
}) => {
  const { env, store } = fixture(onTestFinished);
  const timer = {
    id: 'synthetic',
    sessionId: crypto.randomUUID(),
    date: '2026-03-01',
    startedAt: 1,
    root: 'test',
  };
  await store.start(timer);
  await expect(store.save(pending)).rejects.toThrow('PENDING');
  const restart = outbox(env, origin);
  const active = await restart.timer();
  expect(active?.value).toEqual(timer);
  const unrelated = await restart.save(pending, active!.sealed);
  await expect(store.confirmStop(unrelated)).rejects.toThrow('OUTBOX');
  restart.confirmed(unrelated);
  expect((await store.timer())?.value).toEqual(timer);
  const sealed = await restart.save({...pending,intent:{name:'stop_timer',input:{sessionId:timer.sessionId}}}, active!.sealed);
  expect(() => store.cancel(active!.sealed)).toThrow('CONFLICT');
  await store.confirmStop(sealed);
  expect(await restart.timer()).toBeUndefined();
  expect(await restart.load()).toBeUndefined();
  await restart.start({ ...timer, sessionId: crypto.randomUUID() });
  await expect(store.confirmStop(sealed)).rejects.toThrow('OUTBOX');
  expect(await restart.timer()).toBeDefined();
  await expect(store.save(pending, active!.sealed)).rejects.toThrow('PENDING');
});
const pending = {
  intent: { name: 'create', input: { title: 'synthetic task' } },
  body: JSON.stringify({ ops: [{ id: 'synthetic-op' }] }),
  root: 'synthetic-root',
};

function fixture(cleanup: (fn: () => void) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'outbox-'));
  cleanup(() => rmSync(dir, { recursive: true, force: true }));
  const env = {
    SP_MODE: 'read-write',
    SP_ALLOW_DESTRUCTIVE_OPERATIONS: 'true',
    SP_STATE_DIR: dir,
    SP_CLIENT_ID: 'synthetic-device',
    SP_SYNC_TOKEN: 'synthetic-token',
    SP_ENCRYPTION_PASSWORD: 'synthetic-password',
  };
  return { dir, env, store: outbox(env, origin) };
}

test('unknown SQLite version blocks both reads and acknowledgement without losing the head', async ({ onTestFinished }) => {
  const { dir, store } = fixture(onTestFinished);
  const sealed = await store.save(pending);
  const file = join(dir, 'pending.sqlite');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA user_version=999');
  db.close();
  const before = readFileSync(file);
  await expect(store.load()).rejects.toThrow('OUTBOX');
  expect(() => store.confirmed(sealed)).toThrow('OUTBOX');
  expect(readFileSync(file)).toEqual(before);
});

test('requires a private owner-only directory and database on every access', async ({
  onTestFinished,
}) => {
  const { dir, env, store } = fixture(onTestFinished);
  const file = join(dir, 'pending.sqlite');
  const sealed = await store.save(pending);
  expect(statSync(dir).mode & 0o7777).toBe(0o700);
  expect(statSync(file).mode & 0o7777).toBe(0o600);
  const bytes = readFileSync(file);
  for (const value of [env.SP_SYNC_TOKEN, env.SP_ENCRYPTION_PASSWORD, pending.intent.input.title, pending.body, pending.root])
    expect(bytes.includes(value)).toBe(false);
  for (const mode of [0o750, 0o770, 0o1700]) {
    chmodSync(dir, mode);
    await expect(store.load()).rejects.toThrow(/^CONFIG$/);
  }
  chmodSync(dir, 0o700);
  for (const mode of [0o640, 0o700, 0o400]) {
    chmodSync(file, mode);
    expect(() => store.confirmed(sealed)).toThrow(/^OUTBOX$/);
  }
  chmodSync(file, 0o600);
  const alias = join(dir, 'link');
  linkSync(file, alias);
  await expect(store.load()).rejects.toThrow(/^OUTBOX$/);
  rmSync(alias);
  expect((await store.load())?.sealed).toBe(sealed);
});

test('rejects links in the path, SQLite files and sidecars before use', async ({
  onTestFinished,
}) => {
  const { dir, env, store } = fixture(onTestFinished);
  const alias = join(dir, 'link');
  symlinkSync(dir, alias);
  for (const path of ['relative', alias + '/', join(alias, 'child'), `${dir}/../private`]) {
    await expect(outbox({ ...env, SP_STATE_DIR: path }, origin).load()).rejects.toThrow(/^CONFIG$/);
  }
  const target = join(dir, 'target');
  writeFileSync(target, 'untouched', { mode: 0o600 });
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    const path = join(dir, 'pending.sqlite' + suffix);
    symlinkSync(target, path);
    await expect(store.load()).rejects.toThrow(/^OUTBOX$/);
    rmSync(path);
  }
  expect(readFileSync(target, 'utf8')).toBe('untouched');
  const nested = join(dir, 'state', 'device');
  expect(await outbox({ ...env, SP_STATE_DIR: nested }, origin).load()).toBeUndefined();
  expect(statSync(nested).mode & 0o7777).toBe(0o700);
});

test('read-only restarts cannot claim the queue or discard a timer', async ({ onTestFinished }) => {
  const { env, store } = fixture(onTestFinished);
  const sealed = await store.save(pending);
  for (const SP_MODE of [undefined, 'read-only']) {
    const reader = outbox({ ...env, SP_MODE }, origin);
    expect(() => reader.confirmed(sealed)).toThrow(/^FORBIDDEN$/);
    await expect(reader.replace(sealed, pending)).rejects.toThrow(/^FORBIDDEN$/);
  }
  expect(store.isCurrent(sealed)).toBe(true);
  store.confirmed(sealed);
  await store.start({ id: 't', sessionId: 'session', date: '2026-03-01', startedAt: 1, root: 'r' });
  const restricted = outbox({ ...env, SP_ALLOW_DESTRUCTIVE_OPERATIONS: 'false' }, origin);
  const timer = (await restricted.timer())!;
  expect(() => restricted.cancel(timer.sealed)).toThrow(/^FORBIDDEN$/);
  expect(await store.timer()).toEqual(timer);
  store.cancel(timer.sealed);
  expect(await restricted.timer()).toBeUndefined();
});

function worker(dir: string, env: NodeJS.ProcessEnv) {
  const entry = join(dir, 'worker.mjs');
  buildSync({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import { outbox } from './src/outbox';
        const store = outbox(process.env, ${JSON.stringify(origin)});
        if (process.argv[2] === 'save') {
          try {
            process.stdout.write(await store.save(JSON.parse(process.argv[3])));
          } catch (error) {
            if (error.message !== 'PENDING') throw error;
            process.stdout.write('PENDING');
          }
        } else {
          const saved = await store.load();
          process.stdout.write(JSON.stringify(saved));
          store.confirmed(saved.sealed);
        }`,
    },
    outfile: entry,
    bundle: true,
    format: 'esm',
    platform: 'node',
    banner: {
      js: `import {createRequire} from 'node:module'; const require=createRequire(import.meta.url);`,
    },
  });
  return async (action: string, value = pending) =>
    promisify(execFile)(process.execPath, [entry, action, JSON.stringify(value)], { env });
}

test('a fresh process recovers the exact pending request and can confirm it', async ({
  onTestFinished,
}) => {
  const { dir, env, store } = fixture(onTestFinished);
  const run = worker(dir, env);
  const { stdout: sealed } = await run('save');
  expect(JSON.parse((await run('recover')).stdout)).toEqual({
    value: pending,
    sealed,
  });
  expect(await store.load()).toBeUndefined();
}, 15000);

test('refuses another token and damaged ciphertext without replacing the head', async ({
  onTestFinished,
}) => {
  const { dir, env, store } = fixture(onTestFinished);
  const sealed = await store.save(pending);
  await expect(outbox({ ...env, SP_SYNC_TOKEN: 'other' }, origin).load()).rejects.toThrow('OUTBOX');
  expect(await outbox(env, `${origin}/other`).load()).toBeUndefined();
  const db = new DatabaseSync(join(dir, 'pending.sqlite'));
  try {
    db.prepare('UPDATE pending SET sealed=?').run(sealed.slice(0, -8));
  } finally {
    db.close();
  }
  await expect(store.load()).rejects.toThrow('OUTBOX');
  await expect(store.save(pending)).rejects.toThrow('PENDING');
});

test('competing saves keep one head and stale confirmation cannot delete its successor', async ({
  onTestFinished,
}) => {
  const { dir, env, store } = fixture(onTestFinished);
  const run = worker(dir, env);
  expect(await store.load()).toBeUndefined();
  const values = [pending, { ...pending, body: 'second' }];
  const results = await Promise.all(values.map((value) => run('save', value)));
  const index = results.findIndex((result) => result.stdout !== 'PENDING');
  expect(index).toBeGreaterThanOrEqual(0);
  const sealed = results[index].stdout;
  expect(results[1 - index].stdout).toBe('PENDING');
  expect(await store.load()).toEqual({ value: values[index], sealed });
  store.confirmed(sealed);
  const successor = await store.save(values[1 - index]);
  store.confirmed(sealed);
  expect((await store.load())?.sealed).toBe(successor);
}, 15000);
