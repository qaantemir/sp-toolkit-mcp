import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';

// Keep lab credentials outside the agent's prompt, environment and command line.
const dir = process.argv[2];
const env = JSON.parse(readFileSync(resolve(dir, 'lab.json'), 'utf8'));
if (!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(env.SP_SYNC_URL)) throw Error('LOCAL_ONLY');
const child = spawn(process.execPath, [resolve(dir, '../node_modules/sp-toolkit-mcp/dist/server.js')], {
  env: { ...env, HOME: dir, NODE_TLS_REJECT_UNAUTHORIZED: '1' },
  stdio: ['pipe', 'pipe', 'ignore'],
});
const calls = new Map();
const knownTools = new Set(JSON.parse(readFileSync(new URL('../docs/release/tools.json', import.meta.url), 'utf8'))
  .map(tool => tool.name));
// Clients can restart the MCP process within a single model turn.
let count = 0;
function reserveCall() {
  while (count < 20) {
    try {
      writeFileSync(resolve(dir, `call-${++count}`), '', { flag: 'wx', mode: 0o600 });
      return true;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  return false;
}
const log = record => appendFileSync(resolve(dir, 'trace'), JSON.stringify(record) + '\n', { mode: 0o600 });
createInterface({ input: process.stdin }).on('line', line => {
  const message = JSON.parse(line);
  if (message.method === 'tools/call') {
    const name = knownTools.has(message.params?.name) ? message.params.name : 'invalid';
    if (!reserveCall()) {
      log({ name: 'limit', blockedTool: name, failed: true });
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0', id: message.id, error: { code: -32000, message: 'Evaluation limit reached. Stop.' },
      }) + '\n');
      return;
    }
    calls.set(message.id, {
      name,
      dryRun: message.params.arguments?.dryRun === true,
    });
  }
  child.stdin.write(line + '\n');
}).on('close', () => child.stdin.end());
createInterface({ input: child.stdout }).on('line', line => {
  const message = JSON.parse(line);
  if (calls.has(message.id)) {
    const code = message.result?.structuredContent?.error?.code;
    log({ ...calls.get(message.id), failed: Boolean(message.error || message.result?.isError),
      code: typeof code === 'string' && /^[A-Z_]{1,48}$/.test(code) ? code : undefined });
    calls.delete(message.id);
  }
  process.stdout.write(line + '\n');
});
child.on('close', code => process.exit(code ?? 1));
