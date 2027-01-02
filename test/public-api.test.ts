import { test, expect } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/server';
import { z } from 'zod';
import { commandResults, flowResults, readResults, responseContract } from './response-contract';
import { flows } from '../src/flows';
import { commands } from '../src/commands';
import { readFileSync } from 'node:fs';

test('command data contracts include every single-operation writer', async () => {
  expect(Object.keys(flowResults).sort()).toEqual(Object.keys(flows).sort());
  const results = { ...commandResults, ...flowResults };
  const contracts = {
    tools: Object.fromEntries(Object.keys({ ...commands, ...flows }).sort().map(name =>
      [name, Object.hasOwn(results, name) ? name : 'receipt'])),
    schemas: Object.fromEntries(Object.entries(results).map(([name, schema]) =>
      [name, z.toJSONSchema(schema)])),
  };
  await expect(JSON.stringify(contracts, null, 2) + '\n').toMatchFileSnapshot('../docs/release/command-results.json');
});

test('public structuredContent envelope and error vocabulary', async () => {
  const schema = z.toJSONSchema(responseContract);
  await expect(JSON.stringify(schema, null, 2) + '\n').toMatchFileSnapshot('../docs/release/response.json');
});

test('public MCP discovery contract by access mode', async () => {
  const modes = [];
  for (const [mode, destructive, exclusive] of [['read-only', 'false', 'false'], ['read-write', 'false', 'false'],
    ['read-write', 'true', 'false'], ['read-write', 'true', 'true']]) {
    const server = createServer({
      SP_SYNC_URL: 'https://example.invalid',
      SP_SYNC_TOKEN: 'synthetic',
      SP_ENCRYPTION_PASSWORD: 'synthetic',
      SP_CLIENT_ID: 'contract-test-client',
      SP_MODE: mode,
      SP_ALLOW_DESTRUCTIVE_OPERATIONS: destructive,
      SP_EXCLUSIVE_WRITER: exclusive,
    });
    const client = new Client({ name: 'contract', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(a);
      await client.connect(b);
      const { tools } = await client.listTools();
      const denied = await client.callTool({ name: 'unknown_contract_tool', arguments: {} });
      expect(denied.isError).toBe(true);
      expect(responseContract.parse(denied.structuredContent)).toEqual({
        error: { code: 'UNKNOWN_TOOL' }, lastAcceptedSeq: null,
      });
      modes.push(tools.sort((x, y) => x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
    } finally {
      await client.close();
      await server.close();
    }
  }
  expect(modes.map(m => m.length)).toEqual([52, 142, 164, 164]);
  const [ro, rw, destructive, full] = modes;
  expect(destructive).toEqual(full.map(tool => tool.description?.includes('Requires SP_EXCLUSIVE_WRITER')
    ? { ...tool, description: `Preview only: exclusive writer is not enabled. Execution is unavailable even with confirmation. ${tool.description}` }
    : tool));
  expect(Object.keys(readResults).sort()).toEqual(ro.map(tool => tool.name));
  const reads = Object.fromEntries(Object.entries(readResults).map(([name, schema]) =>
    [name, z.toJSONSchema(schema)]));
  await expect(JSON.stringify(reads, null, 2) + '\n').toMatchFileSnapshot('../docs/release/read-results.json');
  const contract = full.map(tool => ({
    ...tool,
    access: ro.some(t => t.name === tool.name) ? 'read-only' :
      rw.some(t => t.name === tool.name) ? 'read-write' : 'destructive',
  }));
  const expected = JSON.parse(readFileSync('docs/release/tools.json', 'utf8'));
  const descriptions = JSON.parse(readFileSync('docs/release/descriptions-1.2.json', 'utf8'));
  for (const [name, description] of Object.entries(descriptions)) {
    expected.find((tool: {name: string}) => tool.name === name).description = description;
  }
  expect(JSON.stringify(contract)).toBe(JSON.stringify(expected));
});
