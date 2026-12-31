import { spawnSync } from 'node:child_process';
import { expect, test } from 'vitest';
import { version } from '../package.json';
import { diagnose } from '../src/cli';

test('offline diagnostics distinguish local compatibility from a verified remote', async () => {
  expect(await diagnose(['compatibility'], {})).toMatchObject({
    status: 0, output: { schema: 4, remoteChecked: false },
  });
  expect((await diagnose(['--help'], {})).output).toContain('diagnostics export');
  expect((await diagnose(['--version'], {})).output).toBe(version);
  expect((await diagnose(['queue status'], {})).status).toBe(2);
  expect(await diagnose(['config', 'check'], {})).toMatchObject({ status: 2, output: { code: 'CONFIG' } });
  const env = { SP_SYNC_URL: 'https://example.invalid', SP_SYNC_TOKEN: 'synthetic', SP_ENCRYPTION_PASSWORD: 'test' };
  expect(await diagnose(['config', 'check'], env)).toMatchObject({ status: 0, output: { mode: 'read-only' } });
  expect(await diagnose(['queue', 'status'], env)).toMatchObject({ status: 0, output: { timer: 'disabled', queue: 'disabled' } });
});

function cli(args: string[], extra = {}) {
  const result = spawnSync(process.execPath, ['dist/server.js', ...args], {
    encoding: 'utf8',
    env: {
      SP_SYNC_URL: 'http://127.0.0.1:1',
      SP_SYNC_TOKEN: 'synthetic-private-token',
      SP_ENCRYPTION_PASSWORD: 'synthetic-private-password',
      ...extra,
    },
  });
  expect(result.stdout + result.stderr).not.toContain('synthetic-private');
  return result;
}

test('version is available offline', () => {
  expect(cli(['--version']).stdout.trim()).toBe(version);
});

test('invalid configuration and CLI arguments return usage errors', () => {
  expect(cli(['config', 'check'], { SP_MODE: 'typo' }).status).toBe(2);
  expect(cli(['invalid']).status).toBe(2);
});

test('offline CLI validates settings without reaching the server', () => {
  expect(JSON.parse(cli(['config', 'check']).stdout)).toMatchObject({
    mode: 'read-only', profile: 'full', destructive: false, exclusiveWriter: false,
  });
  expect(JSON.parse(cli(['queue', 'status']).stdout).queue).toBe('disabled');
});

test('unreachable diagnostic endpoint produces a redacted failure', () => {
  const result = cli(['diagnostics', 'export']);
  expect(result.status).toBe(3);
  expect(JSON.parse(result.stdout).code).toBe('NETWORK');
});
