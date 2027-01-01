import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { version } from '../package.json';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { connect, type Cursor } from './client';
import { queries, profileDescription } from './queries';
import { diagnostics } from './diagnostics';
import { commands } from './commands';
import { flows, runCommand, runFlow } from './flows';
import { requireValid } from './state';
import { AppliedRefresh, CascadeConflict } from './receipt';
import { confirmations, previewOnly } from './confirmation';

const tools = Object.entries({ ...queries, ...diagnostics }).map(
  ([name, { description, inputSchema }]) => ({
    name,
    description,
    inputSchema,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  }),
);
const codes = new Set(
  (
    'INVALID_PARAMS CONFIRMATION_REQUIRED UNKNOWN_TOOL AUTH CONFIG NETWORK HTTP CONTRACT GAP ORDER E2EE SCHEMA CLOCK APPLIED_REFRESH APPLIED_OUTBOX ' +
    'DECRYPT SNAPSHOT DELTA UNSUPPORTED NO_BASE PAGE_LIMIT REFERENCE HIERARCHY ARCHIVE REDUCER CASCADE_CONFLICT ' +
    'MISSING_SLICE NOT_FOUND MISSING_TIME RANGE COUNTER RESULT_LIMIT RESPONSE_LIMIT FORBIDDEN EXCLUSIVE_REQUIRED CONFLICT REJECTED UNCONFIRMED OUTBOX PENDING'
  ).split(' '),
);
function response(data: Record<string, unknown>, isError = false) {
  const text = JSON.stringify(data);
  requireValid(Buffer.byteLength(text) <= 65536, 'RESULT_LIMIT');
  return { isError, structuredContent: data, content: [{ type: 'text' as const, text }] };
}
function failure(error: unknown) {
  if (error instanceof CascadeConflict)
    return { code: error.message, serverSeq: error.serverSeq, operationId: error.operationId };
  return { code: error instanceof Error && codes.has(error.message) ? error.message : 'FAILED' };
}

export function createServer(config: NodeJS.ProcessEnv) {
  const env = { ...config };
  const server = new Server(
    { name: 'sp-toolkit-mcp', version },
    { capabilities: { tools: {} } },
  );
  const pull = connect(env);
  const plans = confirmations();
  let cursor: Cursor | undefined;
  let queue = Promise.resolve();
  let outstanding = 0;
  const writable = env.SP_MODE === 'read-write';
  const allowDelete = env.SP_ALLOW_DESTRUCTIVE_OPERATIONS === 'true';
  const writes = writable
    ? Object.entries({ ...commands, ...flows })
        .filter(([, c]) => !c.destructive || allowDelete)
        .map(([name, c]) => ({
          name,
          description: previewOnly(name, env)
            ? `Preview only: exclusive writer is not enabled. Execution is unavailable even with confirmation. ${c.description}`
            : c.description,
          inputSchema: c.inputSchema,
          annotations: {
            readOnlyHint: 'readOnly' in c && c.readOnly,
            destructiveHint: c.destructive || (allowDelete && ['sync_push','sync_now','stop_timer'].includes(name)),
            idempotentHint: 'readOnly' in c && c.readOnly,
            openWorldHint: true,
          },
        }))
    : [];
  const visible = [...tools, ...writes].filter(tool => pull.allowsTool(tool.name)).map(tool => ({
    ...tool, description: profileDescription(tool.name, tool.description, pull.allowsTool),
  }));
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: visible }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    if (outstanding >= 64)
      return response({ error: { code: 'BUSY' }, lastAcceptedSeq: cursor?.seq ?? null }, true);
    outstanding++;
    const request = queue.then(async () => {
      try {
        requireValid(pull.allowsTool(params.name), 'UNKNOWN_TOOL');
        if (writable && Object.hasOwn(flows, params.name)) {
          const name = params.name as keyof typeof flows;
          requireValid(!flows[name].destructive || allowDelete, 'FORBIDDEN');
          requireValid(
            flows[name].schema.safeParse(params.arguments ?? {}).success,
            'INVALID_PARAMS',
          );
          cursor = await pull(cursor);
          const root = cursor.seen.values().next().value!;
          const input = plans.check(name, params.arguments ?? {}, cursor.seq, root);
          const r = await runFlow(pull, cursor, name, input, allowDelete);
          cursor = r.next;
          const error = 'error' in r ? r.error : undefined;
          return response(
            {
              seq: cursor.seq,
              checkedAt: new Date().toISOString(),
              data: plans.issue(name, input, r.data, root),
              ...(error ? { error: failure(error), lastAcceptedSeq: cursor.seq } : {}),
            },
            Boolean(error),
          );
        }
        if (writable && Object.hasOwn(commands, params.name)) {
          const name = params.name as keyof typeof commands;
          requireValid(!commands[name].destructive || allowDelete, 'FORBIDDEN');
          requireValid(
            commands[name].schema.safeParse(params.arguments ?? {}).success,
            'INVALID_PARAMS',
          );
          cursor = await pull(cursor);
          const root = cursor.seen.values().next().value!;
          const input = plans.check(name, params.arguments ?? {}, cursor.seq, root);
          const result = await runCommand(pull, cursor, name, input, allowDelete);
          cursor = result.next;
          const error = 'error' in result ? result.error : undefined;
          return response({
            seq: cursor.seq,
            checkedAt: new Date().toISOString(),
            data: plans.issue(name, input, result.data, root),
            ...(error ? {error:failure(error),lastAcceptedSeq:cursor.seq} : {}),
          }, Boolean(error));
        }
        if (Object.hasOwn(diagnostics, params.name)) {
          const read = diagnostics[params.name as keyof typeof diagnostics].parse(params.arguments ?? {});
          cursor = await pull(cursor);
          const data = await read(env, cursor.seq);
          return response({ seq: cursor.seq, checkedAt: new Date().toISOString(), data });
        }
        requireValid(Object.hasOwn(queries, params.name), 'UNKNOWN_TOOL');
        const q = queries[params.name as keyof typeof queries];
        const input = params.arguments ?? {};
        const rebuild = params.name === 'sync_pull' && input.rebuild === true;
        const args = q.parse(input);
        cursor = await pull(rebuild ? undefined : cursor, rebuild);
        const data = q.execute(cursor, args);
        if (writable && params.name === 'sync_status') {
          const item = await pull.pending();
          return response({
            seq: cursor.seq,
            checkedAt: new Date().toISOString(),
            data: {
              ...(data as object),
              pending: item
                ? [
                    {
                      operationId: item.id,
                      command: item.name,
                      expectedSeq: item.seq,
                      status: cursor.seen.has(item.id)
                        ? 'observed'
                        : cursor.seq === item.seq
                          ? 'pending'
                          : 'conflict',
                    },
                  ]
                : [],
            },
          });
        }
        return response({ seq: cursor.seq, checkedAt: new Date().toISOString(), data });
      } catch (e) {
        if (e instanceof AppliedRefresh) {
          cursor=e.next;
          return response({seq:cursor.seq,checkedAt:new Date().toISOString(),data:e.data,
            error:{code:e.message},lastAcceptedSeq:cursor.seq},true);
        }
        return response({ error: failure(e), lastAcceptedSeq: cursor?.seq ?? null }, true);
      }
    });
    queue = request.then(
      () => {},
      () => {},
    );
    return request.finally(() => { outstanding--; });
  });
  return server;
}
