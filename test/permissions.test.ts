import { test, expect, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/server';
import { extendedExamples, writeExamples } from './examples';

test('direct calls cannot bypass discovery, mode or destructive authorization', async () => {
  const protectedTools = new Set([
    'skip_occurrence',
    'delete_task',
    'delete_note',
    'delete_project',
    'delete_section',
    'delete_board',
    'delete_metric',
    'delete_menu_folder',
    'remove_link_attachment',
    'delete_tag',
    'delete_recurrence',
    'delete_habit',
    'set_habit_value',
    'decrement_habit',
    'archive_task',
    'batch_delete_tasks',
    'remove_time_spent',
    'round_time_spent',
    'update_worklog',
    'update_work_session',
    'cancel_timer',
    'cancel_prepared_task',
  ]);
  const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(Error('unexpected network'));
  try {
    for (const [mode,destructive] of [['read-only',false],['read-write',false],['read-write',true]] as const) {
      const mcp = createServer({
        SP_MODE: mode,
        SP_ALLOW_DESTRUCTIVE_OPERATIONS:String(destructive),
        SP_CLIENT_ID: crypto.randomUUID(),
        SP_SYNC_URL: 'https://synthetic.invalid',
        SP_SYNC_TOKEN: 'synthetic',
        SP_ENCRYPTION_PASSWORD: 'synthetic',
      });
      const client = new Client({ name: 'permissions', version: '1' });
      const [a, b] = InMemoryTransport.createLinkedPair();
      await mcp.connect(a);
      await client.connect(b);
      try {
        const { tools } = await client.listTools();
        if (mode==='read-write')
          for (const name of ['sync_push','sync_now','stop_timer'])
            expect(tools.find(t=>t.name===name)?.annotations?.destructiveHint,name).toBe(destructive);
        for (const name of protectedTools)
          expect(tools.find(t=>t.name===name)?.annotations?.destructiveHint,name).toBe(destructive || undefined);
        if (destructive) continue;
        for (const [name, args] of Object.entries({ ...writeExamples, ...extendedExamples })) {
          if (mode === 'read-write' && !protectedTools.has(name)) continue;
          expect(
            tools.some((t) => t.name === name),
            name,
          ).toBe(false);
          const result = await client.callTool({ name, arguments: args });
          expect(result.structuredContent, name).toEqual({
            error: { code: mode === 'read-only' ? 'UNKNOWN_TOOL' : 'FORBIDDEN' },
            lastAcceptedSeq: null,
          });
        }
      } finally {
        await client.close();
        await mcp.close();
      }
    }
    expect(network).not.toHaveBeenCalled();
  } finally {
    network.mockRestore();
  }
});
