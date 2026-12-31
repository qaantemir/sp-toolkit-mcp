import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';

// Pin the harness separately from the package under test.
export function evaluationRevision() {
  const files = ['package-lock.json', 'docs/ru/release/agent-evaluation.md', 'docs/release/tools.json',
    'test/examples.ts', 'test/roundtrip.mjs', 'test/agent-journeys.mjs', 'scripts/browser.mjs', 'scripts/cloud-browser.mjs',
    'scripts/mcp.mjs', 'src/outbox.ts', 'vendor/reducers.js', 'vendor/encryption.ts',
    ...readdirSync('scripts').filter(name => /^agent-.*\.(mjs|py)$/.test(name)).map(name => `scripts/${name}`)];
  const manifest = files.sort().map(file =>
    `${createHash('sha256').update(readFileSync(file)).digest('hex')}  ${file}\n`).join('');
  return { manifest, hash: createHash('sha256').update(manifest).digest('hex') };
}
