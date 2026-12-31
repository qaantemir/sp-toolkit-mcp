import { connect } from './client';
import { version } from '../package.json';

const commands = ['--version', '--help', 'config check', 'compatibility', 'doctor', 'sync status', 'queue status', 'diagnostics export'];

export async function diagnose(args: string[], env: NodeJS.ProcessEnv) {
  const command = args.join(' ');
  const runtime = { version, node: process.version };
  if (!commands.includes(command) || args.some(a => !a || a.includes(' ')))
    return { status: 2, output: 'INVALID_ARGUMENTS' };
  if (command === '--version') return { status: 0, output: version };
  if (command === '--help') return { status: 0, output: `sp-toolkit-mcp [${commands.join(' | ')}]` };
  if (command === 'compatibility')
    return { status: 0, output: { ...runtime, upstream: '20.4.0', schema: 4, remoteChecked: false } };
  try {
    const pull = connect(env);
    const config = {
      ...runtime, mode: env.SP_MODE || 'read-only', profile: env.SP_TOOL_PROFILE ?? 'full',
      destructive: env.SP_ALLOW_DESTRUCTIVE_OPERATIONS === 'true',
      exclusiveWriter: env.SP_EXCLUSIVE_WRITER === 'true',
    };
    if (command === 'config check') return { status: 0, output: config };
    const pending = await pull.pending();
    const queue = config.mode === 'read-only' ? 'disabled' : pending ? 'pending' : 'empty';
    const saved = await pull.timer?.();
    const timer = pull.timer ? saved ? 'active' : 'idle' : 'disabled';
    if (command === 'queue status') return { status: 0, output: { ...config, queue, timer } };
    const cursor = await pull();
    const state = !pending ? queue : cursor.seen.has(pending.id) ? 'observed' :
      pending.seq === cursor.seq ? 'pending' : 'conflict';
    const observedStop = saved && pending?.observesStop(cursor, saved.value.sessionId);
    const detached = saved && !observedStop && !pull.timerMatches(cursor, saved.value);
    return { status: state === 'conflict' || detached ? 3 : 0,
      output: { ...config, queue: state, timer: observedStop ? 'observed' : detached ? 'detached' : timer, replay: 'ok' } };
  } catch (error) {
    const code = error instanceof Error && /^(CONFIG|AUTH|NETWORK|HTTP|DECRYPT|E2EE|SCHEMA|UNSUPPORTED|OUTBOX|GAP|CONTRACT|DELTA|PAGE_LIMIT|RESPONSE_LIMIT|CLOCK|REFERENCE)$/.test(error.message)
      ? error.message : 'FAILED';
    return { status: code === 'CONFIG' ? 2 : 3, output: { ...runtime, code } };
  }
}
