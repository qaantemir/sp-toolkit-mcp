import { test, expect } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { encrypt } from '../vendor/encryption';
import { openReader } from '../scripts/mcp.mjs';
import { examples, fixture } from './examples';
import { createServer as createMcp } from '../src/server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { responseContract } from './response-contract';

test('MCP stdio discovery, refresh, error isolation, GET-only and no writes', async () => {
  const password = randomUUID();
  const token = randomUUID();
  const row = {
    serverSeq: 1,
    receivedAt: Date.now(),
    op: {
      id: randomUUID(),
      clientId: 'lab',
      vectorClock: { lab: 1 },
      schemaVersion: 4,
      isPayloadEncrypted: true,
      entityType: 'ALL',
      actionType: '[SP_ALL] Load(import) all data',
      opType: 'SYNC_IMPORT',
      timestamp: Date.now(),
      payload: await encrypt(JSON.stringify(fixture()), password),
    },
  };
  const requests: string[] = [];
  let status = 200;
  const server = createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    if (req.headers.authorization !== `Bearer ${token}` || status !== 200)
      return res.writeHead(401).end('MUST_NOT_LEAK');
    if(req.url==='/api/sync/devices')return res.end(JSON.stringify({devices:[]}));
    if(req.url==='/api/sync/status')return res.end(JSON.stringify({
      latestSeq:1, devicesOnline:1, storageUsedBytes:20, storageQuotaBytes:100,
    }));
    if(req.url==='/api/sync/restore-points?limit=10')return res.end(JSON.stringify({restorePoints:[]}));
    res.end(
      JSON.stringify({
        latestSeq: 1,
        hasMore: false,
        ops: req.url?.includes('sinceSeq=0') ? [row] : [],
      }),
    );
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error();
  const client = await openReader(`http://127.0.0.1:${address.port}`, token, password);
  try {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(Object.keys(examples).sort());
    for (const t of tools) {
      expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      for (const k of t.inputSchema.required ?? [])
        expect(examples[t.name as keyof typeof examples]).toHaveProperty(k);
      const r = await client.callTool({
        name: t.name,
        arguments: examples[t.name as keyof typeof examples],
      });
      expect(r.structuredContent, t.name).toMatchObject({ seq: 1 });
      responseContract.parse(r.structuredContent);
      expect(JSON.stringify(r)).not.toContain('MUST_NOT_LEAK');
    }
    for (const [name, code] of [
      ['delete_task', 'UNKNOWN_TOOL'],
      ['create_task', 'UNKNOWN_TOOL'],
      ['get_task', 'INVALID_PARAMS'],
      ['constructor', 'UNKNOWN_TOOL'],
    ]) {
      expect((await client.callTool({ name, arguments: {} })).structuredContent).toMatchObject({
        error: { code },
      });
    }
    const journal = /^GET \/api\/sync\/ops\?sinceSeq=[01]&limit=500$/;
    expect(requests.filter(r=>!journal.test(r))).toEqual([
      'GET /api/sync/devices', 'GET /api/sync/status', 'GET /api/sync/restore-points?limit=10',
    ]);
    expect(requests.length).toBe(tools.length+3);
    status = 401;
    const failed = await client.callTool({ name: 'list_tasks' });
    expect(failed.structuredContent).toEqual({ error: { code: 'AUTH' }, lastAcceptedSeq: 1 });
    responseContract.parse(failed.structuredContent);
    expect(requests.at(-1)).toMatch(journal);
  } finally {
    await client.close();
    server.close();
  }
}, 30000);

test('parallel calls serialize refresh; invalid requests do not fetch; result ceiling and no stale fallback', async () => {
  const password = randomUUID();
  const data = fixture();
  data.note.entities.n.content = 'x'.repeat(65537);
  const op = {
    id: randomUUID(),
    clientId: 'lab',
    vectorClock: { lab: 1 },
    schemaVersion: 4,
    isPayloadEncrypted: true,
    entityType: 'ALL',
    actionType: '[SP_ALL] Load(import) all data',
    opType: 'SYNC_IMPORT',
    timestamp: Date.now(),
    payload: await encrypt(JSON.stringify(data), password),
  };
  const paths: string[] = [];
  const http = createServer((req, res) => {
    paths.push(req.url!);
    res.end(
      JSON.stringify({
        latestSeq: 1,
        hasMore: false,
        ops: paths.length === 1 ? [{ op, serverSeq: 1, receivedAt: 1 }] : [],
      }),
    );
  }).listen(0, '127.0.0.1');
  await once(http, 'listening');
  const address = http.address();
  if (!address || typeof address === 'string') throw Error();
  const mcp = createMcp({
    SP_SYNC_URL: `http://127.0.0.1:${address.port}`,
    SP_SYNC_TOKEN: randomUUID(),
    SP_ENCRYPTION_PASSWORD: password,
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'lab', version: '1' });
  await mcp.connect(a);
  await client.connect(b);
  try {
    expect((await client.listTools()).tools.length).toBe(Object.keys(examples).length);
    expect((await client.callTool({ name: 'delete_task' })).isError).toBe(true);
    expect(paths.length).toBe(0);
    const [big, ok] = await Promise.all([
      client.callTool({ name: 'get_note', arguments: { id: 'n' } }),
      client.callTool({ name: 'list_notes' }),
    ]);
    expect(big.structuredContent).toMatchObject({ error: { code: 'RESULT_LIMIT' } });
    expect(ok.structuredContent).toMatchObject({ data: { total: 1 } });
    expect(paths).toEqual(['/api/sync/ops?sinceSeq=0&limit=500', '/api/sync/ops?sinceSeq=1&limit=500']);
    http.close();
    const offline = await client.callTool({ name: 'sync_status' });
    expect(offline.structuredContent).toEqual({ error: { code: 'NETWORK' }, lastAcceptedSeq: 1 });
  } finally {
    http.close();
    await client.close();
    await mcp.close();
  }
});
