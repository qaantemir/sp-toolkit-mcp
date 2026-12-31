import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect, test } from 'vitest';

test('agent evaluation call limit survives a stdio restart', async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'eval-limit-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'case');
  mkdirSync(dir);
  mkdirSync(join(root, 'node_modules'));
  symlinkSync(process.cwd(), join(root, 'node_modules/sp-toolkit-mcp'));
  writeFileSync(join(dir, 'lab.json'), JSON.stringify({
    SP_SYNC_URL: 'http://127.0.0.1:19876', SP_SYNC_TOKEN: 'synthetic', SP_ENCRYPTION_PASSWORD: 'synthetic',
  }));
  for (const count of [19, 1]) {
    const client = new Client({ name: 'limit-test', version: '1' });
    try {
      await client.connect(new StdioClientTransport({
        command: process.execPath, args: [resolve('scripts/agent-stdio.mjs'), dir],
      }));
      const call = () => client.callTool({ name: 'missing' });
      for (let i = 0; i < count; i++)
        expect((await call()).structuredContent).toMatchObject({ error: { code: 'UNKNOWN_TOOL' } });
      if (count === 1) {
        await expect(client.callTool({ name: 'create_task', arguments: { title: 'private' } }))
          .rejects.toThrow('Evaluation limit reached');
        await expect(call()).rejects.toThrow('Evaluation limit reached');
        const trace = readFileSync(join(dir, 'trace'), 'utf8');
        expect(trace).not.toMatch(/private|missing/);
        expect(trace.trim().split('\n').slice(-2).map(line => JSON.parse(line))).toEqual([
          { name: 'limit', blockedTool: 'create_task', failed: true },
          { name: 'limit', blockedTool: 'invalid', failed: true },
        ]);
      }
    } finally { await client.close(); }
  }
});
