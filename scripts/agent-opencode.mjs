import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

export async function evaluate({ prompt, command, cwd }) {
  let config;
  try {
    config = await mkdtemp(join(resolve(cwd), '.config-'));
    await mkdir(join(config, 'opencode'));
    await writeFile(join(config, 'opencode', 'opencode.json'), JSON.stringify({
      permissions: [
        { action: '*', resource: '*', effect: 'deny' },
        { action: 'sp_*', resource: '*', effect: 'allow' },
      ],
      mcp: { servers: { sp: { type: 'local', command, codemode: false } } },
    }));
    // Keep the client's data directory for native login, isolate its settings.
    const { HOME, PATH, XDG_DATA_HOME } = process.env;
    const { stdout } = await promisify(execFile)('opencode', [
      '--standalone', 'run', '--archived', '--format', 'json',
      '--model', 'opencode-go/deepseek-v4.1-flash', '--', prompt,
    ], {
      cwd, timeout: 120_000, maxBuffer: 8 * 1024 * 1024,
      env: { HOME, PATH, XDG_DATA_HOME, XDG_CONFIG_HOME: config, NODE_TLS_REJECT_UNAUTHORIZED: '1' },
    });
    let text = '';
    let tokens = 0;
    for (const line of stdout.trim().split('\n')) {
      const { type, part } = JSON.parse(line);
      if (type === 'error') throw new Error();
      if (type === 'step_start') text = '';
      if (type === 'text') text += part.text;
      if (type === 'step_finish') {
        const { input, output, reasoning, cache } = part.tokens;
        tokens += input + output + reasoning + cache.read + cache.write;
      }
    }
    if (!text.trim() || !Number.isSafeInteger(tokens) || tokens <= 0) throw new Error();
    return { text: text.trim(), tokens };
  } catch {
    throw new Error('OpenCode evaluation failed');
  } finally {
    if (config) await rm(config, { recursive: true, force: true });
  }
}
