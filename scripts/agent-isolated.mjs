import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { sensitive } from './agent-redaction.mjs';

// Only the parent has credentials. The isolated client gets two framed pipes,
// not the repository, the host network, the user's HOME or provider login.
export async function evaluate({ client, profile, mode, root, prompt, command, token, password, observe, consent }) {
  const { PATH, SP_HERMES_SRC, SP_HERMES_VENV, OPENCODE_GO_API_KEY: key } = process.env;
  if (!key || process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '1') throw Error('PROVIDER_CONFIG');
  const signal = AbortSignal.timeout(120000);
  const session = randomUUID();
  const options = { stdio: ['pipe', 'pipe', 'ignore'], timeout: 120000 };
  const sandbox = spawn('python', [resolve('scripts/agent-discovery.py'), '--isolated', root, client, profile, mode],
    { ...options, env: { PATH, SP_HERMES_SRC, SP_HERMES_VENV } });
  const mcp = spawn(command[0], command.slice(1), { ...options, env: { PATH, NODE_TLS_REJECT_UNAUTHORIZED: '1' } });
  const answers = createInterface({ input: mcp.stdout })[Symbol.asyncIterator]();
  const send = data => sandbox.stdin.write(JSON.stringify(data) + '\n');
  const closed = once(mcp, 'close');
  let requests = 0;
  let reply, delivered, firstTokens = 0;
  try {
    send({ prompt });
    for await (const line of createInterface({ input: sandbox.stdout })) {
      const { result, mcp: call, provider } = JSON.parse(line);
      if (result && requests) {
        if (sensitive(result.text, [token, password, key])) throw Error('REDACTION');
        if (consent && !reply && (reply = consent.reply())) {
          firstTokens = result.tokens;
          send({ followup: reply });
          continue;
        }
        return { ...result, tokens: firstTokens + result.tokens };
      }
      if (call) {
        const archive = call.method === 'tools/call' && call.params?.name === 'archive_task';
        const args = call.params?.arguments;
        if (archive && args?.dryRun !== true) {
          if (!consent || profile !== 'full' || mode !== 'X') throw Error('ARCHIVE_CONSENT');
          consent.execute(args, delivered);
        }
        mcp.stdin.write(JSON.stringify(call) + '\n');
        const body = call.id === undefined ? '' : (await answers.next()).value;
        if (body === undefined) throw Error('MCP_DISCONNECTED');
        if (call.method === 'tools/call' && body) {
          const output = JSON.parse(body).result;
          if (archive && args?.dryRun === true) consent?.preview(args, output);
          observe(call.params, output);
        }
        send({ status: 200, type: 'application/json', body });
        continue;
      }
      if (provider?.model !== 'deepseek-v4.1-flash' || !provider.tools?.length || ++requests > 24)
        throw Error('PROVIDER_REQUEST');
      if (reply && !delivered) {
        const last = provider.messages?.at(-1);
        const content = Array.isArray(last?.content) ? last.content.map(p => p.text).join('') : last?.content;
        if (last?.role !== 'user' || content?.trim() !== reply) throw Error('ARCHIVE_CONSENT');
        delivered = reply;
      }
      const body = JSON.stringify({ ...provider, temperature: 0, seed: 42 });
      if (sensitive(body, [token, password, key])) throw Error('REDACTION');
      const response = await fetch('https://opencode.ai/inference/go/openai/v1/chat/completions', {
        method: 'POST', redirect: 'error', signal, body,
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'x-opencode-session': session },
      });
      if (!response.ok) throw Error(`PROVIDER_HTTP_${response.status}`);
      send({ status: 200, type: provider.stream ? 'text/event-stream' : 'application/json', body: await response.text() });
    }
    throw Error('ISOLATED_CLIENT');
  } finally {
    sandbox.kill();
    mcp.stdin.end();
    await closed;
  }
}
