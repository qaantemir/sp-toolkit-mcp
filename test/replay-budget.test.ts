import { expect, test, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/server';
import { readPage } from '../src/client';

test('one replay shares a byte budget across otherwise valid pages', async () => {
  const budget = { remaining: 6 };
  await expect(readPage(new Response('"é"'), 4, budget)).resolves.toBe('é');
  await expect(readPage(new Response('[]'), 4, budget)).resolves.toEqual([]);
  await expect(readPage(new Response('{}'), 4, budget)).rejects.toThrow('RESPONSE_LIMIT');
});

test('a saturated server rejects excess calls and recovers after draining', async () => {
  let release!: (response: Response) => void;
  const first = new Promise<Response>(resolve => { release = resolve; });
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(Error()).mockReturnValueOnce(first);
  const server = createServer({
    SP_SYNC_URL: 'https://example.invalid', SP_SYNC_TOKEN: 'test', SP_ENCRYPTION_PASSWORD: 'test',
  });
  const client = new Client({ name: 'budget', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(a);
    await client.connect(b);
    const call = () => client.callTool({ name: 'sync_status', arguments: {} });
    const pending = Array.from({ length: 64 }, call);
    expect(await call()).toMatchObject({ structuredContent: { error: { code: 'BUSY' } } });
    release(new Response('', { status: 503 }));
    await Promise.all(pending);
    expect(await call()).toMatchObject({ structuredContent: { error: { code: 'NETWORK' } } });
    expect(fetch).toHaveBeenCalledTimes(65);
  } finally {
    fetch.mockRestore();
    await client.close();
    await server.close();
  }
});
