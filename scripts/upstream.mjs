import { execFileSync } from 'node:child_process';

const pin = '6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8';
const contracts = {
  schema: /^packages\/shared-schema\//,
  sync: /^packages\/(sync-core|sync-providers)\//,
  server: /^packages\/super-sync-server\/(src|prisma|package\.json)/,
  replay: /^src\/app\/(op-log|root-store)\//,
  actions: /^src\/app\/.*\.actions\.ts$/,
  reducers: /^src\/app\/.*reducer.*\.ts$/,
  effects: /^src\/app\/.*\.effects?\.ts$/,
  domain: /^src\/app\/.*\.ts$/,
  dependencies: /^(package(-lock)?\.json|pnpm-lock\.yaml|yarn\.lock)$/,
};

export function compare(cwd, baseline = pin) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 16 << 20 });
  const candidate = git('rev-parse', '--verify', 'HEAD^{commit}').trim();
  const files = git('diff', '--no-ext-diff', '--no-renames', '--name-only', '-z', baseline, candidate);
  const changes = {};
  for (const file of files.split('\0')) {
    if (file.endsWith('.spec.ts')) continue;
    for (const [area, pattern] of Object.entries(contracts)) {
      if (!pattern.test(file)) continue;
      (changes[area] ??= []).push(file);
      break;
    }
  }
  return { baseline, candidate, status: Object.keys(changes).length ? 'review-required' : 'compatible', changes };
}

if (import.meta.main) {
  if (!process.argv[2]) throw Error('Usage: node scripts/upstream.mjs <SP checkout>');
  const report = compare(process.argv[2]);
  console.log(JSON.stringify(report, null, 2));
  if (report.status !== 'compatible') process.exitCode = 1;
}
