import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';

export async function evaluate({ prompt, command, cwd }) {
  const home = await mkdtemp(join(cwd, 'hermes-'));
  try {
    const [node, ...args] = command;
    await writeFile(join(home, 'config.yaml'), JSON.stringify({
      tools: { tool_search: { enabled: 'off' } },
      mcp_servers: { sp: { command: node, args, env: { NODE_TLS_REJECT_UNAUTHORIZED: '1' } } },
    }), { mode: 0o600 });
    await promisify(execFile)('hermes', [
      'chat', '--quiet', '--ignore-rules', '--provider', 'opencode-go',
      '--model', 'deepseek-v4.1-flash', '--toolsets', 'sp', `--query=${prompt}`,
    ], {
      cwd, timeout: 120_000,
      env: {
        HOME: home, HERMES_HOME: home, PATH: process.env.PATH,
        OPENCODE_GO_BASE_URL: 'https://opencode.ai/inference/go/openai/v1',
        NODE_TLS_REJECT_UNAUTHORIZED: '1', OPENCODE_GO_API_KEY: process.env.OPENCODE_GO_API_KEY,
      },
    });
    const db = new DatabaseSync(join(home, 'state.db'), { readOnly: true });
    try {
      const result = db.prepare(`SELECT content AS text, input_tokens + output_tokens AS tokens
        FROM messages JOIN sessions ON sessions.id = messages.session_id
        WHERE role = 'assistant' AND tool_calls IS NULL ORDER BY messages.id DESC LIMIT 1`).get();
      if (!result?.text || !result.tokens) throw Error('EMPTY_RESPONSE');
      if (result.text.includes(process.env.OPENCODE_GO_API_KEY)
        || /bearer\s|[a-z0-9_-]{32,}|(?:password|token|api[_-]?key)\s*[:=]/i.test(
          result.text.replace(/\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/gi, '')
        )) throw Error('REDACTION');
      return { text: result.text, tokens: result.tokens };
    } finally {
      db.close();
    }
  } catch (error) {
    // Hermes diagnostics can contain the prompt and server arguments.
    if (['REDACTION','EMPTY_RESPONSE'].includes(error.message)) throw error;
    if (error.killed && error.signal === 'SIGTERM') throw Error('Hermes: timeout (120s)');
    const status = /\b(?:HTTP|status(?: code)?|error code)[: ]+([45]\d\d)\b/i.exec(`${error.stdout} ${error.stderr}`);
    if (status) throw Error(`Hermes: HTTP ${status[1]} (deepseek-v4.1-flash)`);
    if (Number.isInteger(error.code)) throw Error(`Hermes: process exit ${error.code}`);
    if (error.code === 'ERR_SQLITE_ERROR') throw Error('Hermes: session database unavailable');
    throw new Error('Hermes: no verified response from OpenCode Go deepseek-v4.1-flash');
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}
