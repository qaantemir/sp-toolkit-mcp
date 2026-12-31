import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, test, vi } from 'vitest';
import { createServer } from '../src/server';
import { snapshot } from '../src/state';
import { encrypt } from '../vendor/encryption';
import { fixture } from './examples';

test('diagnostics stay on the account that supplied the cursor', async ({ onTestFinished }) => {
  const config = { SP_SYNC_URL: 'https://first.invalid', SP_SYNC_TOKEN: 'first',
    SP_ENCRYPTION_PASSWORD: crypto.randomUUID() };
  const op = {
    id: crypto.randomUUID(), clientId: 'lab', timestamp: Date.now(), schemaVersion: 4,
    actionType: '[SP_ALL] Load(import) all data', entityType: 'ALL', opType: 'SYNC_IMPORT',
    vectorClock: { lab: 1 }, isPayloadEncrypted: true,
    payload: await encrypt(JSON.stringify(snapshot.parse(fixture())), config.SP_ENCRYPTION_PASSWORD),
  };
  const request = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ ops: [{ op, serverSeq: 1, receivedAt: op.timestamp }],
      latestSeq: 1, hasMore: false, snapshotVectorClock: op.vectorClock }))
    .mockResolvedValueOnce(Response.json({ devices: [] }))
    .mockRejectedValue(Error('unexpected request'));
  onTestFinished(() => { request.mockRestore(); });
  const server = createServer(config);
  const client = new Client({ name: 'account-binding', version: '1' });
  const [a,b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  onTestFinished(async () => { await client.close(); await server.close(); });
  config.SP_SYNC_URL = 'https://second.invalid';
  config.SP_SYNC_TOKEN = 'second';
  expect((await client.callTool({ name: 'list_devices', arguments: {} })).isError).toBeFalsy();
  expect(request).toHaveBeenLastCalledWith('https://first.invalid/api/sync/devices',
    expect.objectContaining({ headers: { Authorization: 'Bearer first' } }));
});
