import { callOwned, openReader } from '../scripts/mcp.mjs';
import { randomUUID } from 'node:crypto';
import { writeExamples } from './examples.ts';

export async function taskCycle(url, token, password, seq, verify, entry, live = false) {
  if (url !== (live ? 'https://sync.super-productivity.com' : 'http://127.0.0.1:19876'))
    throw Error('ORIGIN');
  const writer = await openReader(url, token, password, entry, live ? live.writer : randomUUID(), true, true);
  const run = `SP-LAB-${randomUUID()}`;
  let id;
  try {
    for (const [name, example] of Object.entries(writeExamples)) {
      if (name.endsWith('_note')) continue;
      const args = { ...example, expectedSeq: seq };
      if (id) args.id = id;
      if (args.title) args.title = run + args.title;
      if (!live) {
        const invalid = await writer.callTool({ name, arguments: { ...args, unknown: true } });
        if (invalid.structuredContent?.error?.code !== 'INVALID_PARAMS') throw Error('VALIDATION');
      }
      if (id) {
        const check = await writer.callTool({ name: 'get_task', arguments: { id } });
        const t = check.structuredContent?.data;
        if (
          check.isError ||
          check.structuredContent.seq !== seq ||
          t.id !== id ||
          t.projectId !== 'INBOX_PROJECT' ||
          t.title !== run + (name === 'update_task' ? 'Synthetic' : 'Edited') ||
          t.parentId ||
          t.subTaskIds?.length
        )
          throw Error('OWNER');
      } else if (name !== 'create_task') throw Error('ORDER');
      const r = await callOwned(writer, { name, arguments: args }, new Set([id]));
      if (r.isError) throw Error('CYCLE_' + name + '_' + r.structuredContent?.error?.code);
      const result = r.structuredContent;
      if (!id) id = result.data.id;
      if (!id || result.data.id !== id || result.seq !== ++seq) throw Error('ACK');
      await verify(seq, name, id, run);
    }
  } finally {
    await writer.close();
  }
}

export async function noteCycle(url, token, password, projectId, initial, verify, entry, live = false) {
  if (url !== (live ? 'https://sync.super-productivity.com' : 'http://127.0.0.1:19876'))
    throw Error('ORIGIN');
  const run = `SP-LAB-${randomUUID()}`;
  const writer = await openReader(url, token, password, entry,
    live ? live.writer : 'mcp_' + randomUUID(), true);
  const owned = new Set();
  let seq = initial;
  const call = async (name, args) => {
    const r = await writer.callTool({ name, arguments: args });
    if (r.isError) throw Error('CYCLE_' + name + '_' + r.structuredContent?.error?.code);
    return r.structuredContent;
  };
  try {
    const before = await call('list_notes', { projectId, limit: 100 });
    if (before.seq !== seq || before.data.total > 99) throw Error('BASE');
    let id;
    for (const name of ['create_note', 'update_note', 'delete_note']) {
      if (url === 'http://127.0.0.1:19876') {
        const invalid = await writer.callTool({ name, arguments: { ...writeExamples[name], unknown: true } });
        if (invalid.structuredContent?.error?.code !== 'INVALID_PARAMS') throw Error('VALIDATION');
      }
      const content = name === 'create_note' ? run : run + ' edited';
      if (name !== 'create_note') {
        const n = await call('get_note', { id });
        if (
          !owned.has(id) ||
          n.seq !== seq ||
          n.data.projectId !== projectId ||
          n.data.content !== (name === 'update_note' ? run : content)
        )
          throw Error('OWNER');
      }
      const r = await call(name, {
        expectedSeq: seq,
        ...(id ? { id } : { projectId }),
        ...(name === 'delete_note' ? {} : { content }),
      });
      if (r.seq !== seq + 1 || r.data.status !== 'confirmed' || !r.data.id) throw Error('ACK');
      if (!id) {
        id = r.data.id;
        if (before.data.items.some((n) => n.id === id)) throw Error('COLLISION');
        owned.add(id);
      }
      if (r.data.id !== id) throw Error('ID');
      seq = r.seq;
      await verify(seq, name);
    }
    const after = await call('list_notes', { projectId, limit: 100 });
    if (after.seq !== seq || JSON.stringify(before.data) !== JSON.stringify(after.data))
      throw Error('CLEANUP');
  } finally {
    await writer.close();
  }
}
