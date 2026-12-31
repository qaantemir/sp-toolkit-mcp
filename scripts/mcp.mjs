import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

export function liveWriters({ SP_TEST_CLIENT_ID: writer, SP_TEST_PEER_ID: peer }) {
  if (writer === peer || ![writer, peer].every(id => /^[A-Za-z0-9_-]{16,64}$/.test(id ?? '')))
    throw Error('LIVE_WRITERS');
  return { writer, peer };
}

// Test-only approval: the harness has already registered the entities it owns.
export async function callOwned(client, request, owned) {
  const { name, arguments: args } = request;
  if (!['delete_task','batch_delete_tasks','delete_project','delete_tag','delete_menu_folder',
    'delete_recurrence','archive_task'].includes(name) || args.dryRun)
    return client.callTool(request);
  const preview = await client.callTool({ name, arguments: { ...args, dryRun: true } });
  if (preview.isError) return preview;
  const { seq, data } = preview.structuredContent;
  if (seq !== args.expectedSeq || data.expectedSeq !== seq || data.status !== 'preview' ||
      !Array.isArray(data.affectedIds) || !data.affectedIds.length ||
      new Set(data.affectedIds).size !== data.affectedIds.length ||
      (name === 'batch_delete_tasks'
        ? !isDeepStrictEqual(data.affectedIds, args.items.map(item => item.id))
        : data.affectedIds[0] !== args.id) ||
      !isDeepStrictEqual(data.sessionDays ?? [], args.sessionDays ?? []) ||
      !isDeepStrictEqual(data.sessionDates ?? [], args.sessionDates ?? []) ||
      data.affectedIds.some(id => !owned.has(id)) || !data.confirmationId ||
      data.operation !== name || data.count !== data.affectedIds.length) throw Error('PLAN_SCOPE');
  return client.callTool({ name, arguments: { ...args, confirmationId: data.confirmationId } });
}

export async function openReader(
  url,
  token,
  password,
  entry = resolve(import.meta.dirname, '../dist/server.js'),
  clientId = '',
  destructive = false,
  exclusive = false,
) {
  const client = new Client({ name: 'sp-lab', version: '1' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    stderr: 'ignore',
    env: {
      SP_SYNC_URL: url,
      SP_SYNC_TOKEN: token,
      SP_ENCRYPTION_PASSWORD: password,
      NODE_TLS_REJECT_UNAUTHORIZED: '1',
      SP_MODE: clientId ? 'read-write' : 'read-only',
      SP_CLIENT_ID: clientId,
      SP_ALLOW_DESTRUCTIVE_OPERATIONS: String(destructive),
      SP_EXCLUSIVE_WRITER: String(exclusive),
    },
  });
  try {
    await client.connect(transport);
  } catch {
    await transport.close();
    throw Error('START');
  }
  return client;
}
