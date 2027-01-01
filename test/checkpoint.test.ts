import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync,
  symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { argon2id } from 'hash-wasm';
import { deriveKeyFromPassword } from '../vendor/encryption';
import { checkpoint } from '../src/checkpoint';

test('native derivation matches pinned WASM parameters and UTF-8', async () => {
  const salt = new Uint8Array(16).fill(17);
  const password = 'Синтетика 🔑';
  const reference = await argon2id({ password, salt, hashLength: 32, memorySize: 65536,
    iterations: 3, parallelism: 1, outputType: 'binary' });
  expect((await deriveKeyFromPassword(password, salt)).keyBytes).toEqual(reference);
});

test('atomic cache rejects stale writers, substitution, partial writes and unsafe modes', ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), 'sp-check-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const env = { SP_SYNC_TOKEN: randomUUID(), SP_ENCRYPTION_PASSWORD: randomUUID() };
  const open = (endpoint = 'lab') => checkpoint(dir, endpoint, env);
  const writer = open(), stale = open();
  expect(writer.load()).toBeUndefined();
  expect(stale.load()).toBeUndefined();
  expect(writer.save(1)).toBe(true);
  expect(stale.save(0)).toBe(false);
  const path = join(dir, readdirSync(dir)[0]);
  const valid = readFileSync(path);
  for (const fault of ['ENOMEM', 'ENOSPC', 'SIGKILL']) {
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import fs from 'node:fs';
      import v8 from 'node:v8';
      import { syncBuiltinESMExports } from 'node:module';
      import { checkpoint } from './src/checkpoint.ts';
      const store = checkpoint(process.env.DIR, 'lab', process.env);
      if (store.load() !== 1) process.exit(2);
      if (process.env.FAULT === 'ENOMEM') {
        v8.serialize = () => { throw new RangeError('allocation failed'); };
      } else fs.fsyncSync = () => {
        if (process.env.FAULT === 'SIGKILL') process.kill(process.pid, 'SIGKILL');
        throw Object.assign(Error(), { code: 'ENOSPC' });
      };
      syncBuiltinESMExports();
      if (store.save(2)) process.exit(3);
    `], { env: { ...env, DIR: dir, FAULT: fault } });
    expect(fault === 'SIGKILL' ? child.signal : child.status).toBe(fault === 'SIGKILL' ? 'SIGKILL' : 0);
    expect(open().load()).toBe(1);
  }
  const other = open('other');
  other.load();
  expect(other.save(3)).toBe(true);
  const otherPath = readdirSync(dir).map(name => join(dir, name)).find(p => p !== path && p.endsWith('.cache'))!;
  copyFileSync(path, otherPath);
  expect(other.load()).toBeUndefined();
  const account = checkpoint(dir, 'lab', { ...env, SP_SYNC_TOKEN: randomUUID() });
  expect(account.load()).toBeUndefined();
  expect(account.save(4)).toBe(true);
  const accountPath = readdirSync(dir).map(name => join(dir, name))
    .find(p => p !== path && p !== otherPath && p.endsWith('.cache'))!;
  copyFileSync(path, accountPath);
  expect(account.load()).toBeUndefined();
  for (const index of [0, valid.length - 1]) {
    const damaged = Buffer.from(valid);
    damaged[index] ^= 1;
    writeFileSync(path, damaged);
    expect(open().load()).toBeUndefined();
  }
  writeFileSync(path, valid);
  chmodSync(path, 0o644);
  expect(open().load()).toBeUndefined();
  chmodSync(path, 0o600);
  truncateSync(path, 16 * 1024 * 1024 + 1);
  expect(open().load()).toBeUndefined();
  rmSync(path);
  symlinkSync(otherPath, path);
  const linked = open();
  expect(linked.load()).toBeUndefined();
  expect(linked.save(5)).toBe(false);
  expect(readFileSync(otherPath).equals(valid)).toBe(true);
  chmodSync(dir, 0o755);
  const unsafe = open();
  expect(unsafe.load()).toBeUndefined();
  expect(unsafe.save(6)).toBe(false);
}, 15000);
