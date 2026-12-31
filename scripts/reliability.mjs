import { spawnSync } from 'node:child_process';

const [profile = 'smoke', seed = '11001', ...extra] = process.argv.slice(2);
const hours = new Map([['smoke', 0], ['property', 0], ['stress', 0], ['24h', 24], ['72h', 72]]);
if (!hours.has(profile) || extra.length || !/^\d{1,10}$/.test(seed) || Number(seed) > 0xffffffff)
  throw Error('Usage: node scripts/reliability.mjs [smoke|property|stress|24h|72h] [uint32 seed]');

const duration = profile === 'smoke' ? 2000 : hours.get(profile) * 3600000;
const result = spawnSync(process.execPath, [
  'node_modules/vitest/vitest.mjs', 'run', 'test/reliability.test.ts', '--disableConsoleIntercept',
], {
  stdio: 'inherit',
  env: { ...process.env, TZ: 'UTC', REL_PROFILE: profile, REL_SEED: seed, REL_MS: String(duration) },
  timeout: duration + 300000,
  killSignal: 'SIGKILL',
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
