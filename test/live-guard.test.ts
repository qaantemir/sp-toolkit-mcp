import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { liveWriters } from '../scripts/mcp.mjs';

test('live writes require distinct persistent IDs from the private lab configuration', () => {
  const writer = crypto.randomUUID(), peer = crypto.randomUUID();
  for (const id of [undefined, '', writer, 'short', '../' + peer])
    expect(() => liveWriters({ SP_TEST_CLIENT_ID: writer, SP_TEST_PEER_ID: id })).toThrow('LIVE_WRITERS');
  expect(liveWriters({ SP_TEST_CLIENT_ID: writer, SP_TEST_PEER_ID: peer })).toEqual({ writer, peer });
});

test.each(['--write', '--inspect-domains', '--queries'])('live refuses insecure TLS before configuration: %s', flag => {
  const result = spawnSync(process.execPath, [resolve('scripts/live.mjs'), flag], {
    cwd: '/',
    env: { NODE_TLS_REJECT_UNAUTHORIZED: '0' },
    encoding: 'utf8',
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('LIVE_TLS_REQUIRED');
  expect(result.stdout).toBe('');
});
