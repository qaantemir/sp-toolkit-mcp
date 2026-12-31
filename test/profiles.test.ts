import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, test, vi } from 'vitest';
import { connect } from '../src/client';
import { commands } from '../src/commands';
import { diagnostics } from '../src/diagnostics';
import { flows, runFlow } from '../src/flows';
import { toolProfile } from '../src/profiles';
import { queries } from '../src/queries';
import { createServer } from '../src/server';
import { snapshot } from '../src/state';
import { encrypt } from '../vendor/encryption';
import { examples, extendedExamples, fixture, writeExamples } from './examples';

const env = {
  SP_SYNC_URL: 'https://synthetic.invalid',
  SP_SYNC_TOKEN: crypto.randomUUID(),
  SP_ENCRYPTION_PASSWORD: crypto.randomUUID(),
  SP_CLIENT_ID: crypto.randomUUID(),
  SP_MODE: 'read-write',
};

test('default full covers the registry; invalid profiles fail closed', () => {
  const full = new Set(Object.keys({...queries, ...diagnostics, ...commands, ...flows}));
  expect(toolProfile({})).toEqual(full);
  expect(toolProfile({SP_TOOL_PROFILE:'full'})).toEqual(full);
  const minimal = toolProfile({SP_TOOL_PROFILE:'minimal'});
  const standard = toolProfile({SP_TOOL_PROFILE:'standard'});
  expect(minimal.has('create_task')).toBe(true);
  expect(minimal.has('create_note')).toBe(false);
  expect(standard.has('create_note')).toBe(true);
  expect(standard.has('delete_board')).toBe(false);
  const groups = ['tasks','subtasks','planner','projects','tags','notes','recurrence','time_tracking',
    'habits','archive','sync','workspace','settings'];
  const tools = groups.flatMap(SP_TOOL_GROUPS => [...toolProfile({SP_TOOL_PROFILE:'custom',SP_TOOL_GROUPS})]);
  expect(tools.sort()).toEqual([...full].sort());
  for (const [group, tool] of [['tasks','create_task'],['subtasks','create_subtask'],
    ['workspace','create_board'],['settings','update_task_settings'],['time_tracking','start_timer']])
    expect(toolProfile({SP_TOOL_PROFILE:'custom',SP_TOOL_GROUPS:group}).has(tool)).toBe(true);
  for (const [SP_TOOL_PROFILE, SP_TOOL_GROUPS] of [
    ['unknown'], ['custom'], ['custom',''], ['custom','tasks,'], ['custom','tasks,tasks'],
    ['custom','constructor'], ['full','tasks'], [undefined,'tasks'],
  ]) expect(() => connect({...env, SP_TOOL_PROFILE, SP_TOOL_GROUPS})).toThrow('CONFIG');
});

test.for(['RO', 'RW', 'D', 'X'])('minimal exposes only read-only list_projects from projects in %s', async (mode, {onTestFinished}) => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(Error());
  onTestFinished(() => { fetch.mockRestore(); });
  const server = createServer({ ...env, SP_TOOL_PROFILE: 'minimal',
    SP_MODE: mode === 'RO' ? 'read-only' : 'read-write',
    SP_ALLOW_DESTRUCTIVE_OPERATIONS: String(mode === 'D' || mode === 'X'),
    SP_EXCLUSIVE_WRITER: String(mode === 'X') });
  const client = new Client({ name: 'minimal', version: '1' });
  const [a,b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  onTestFinished(async () => { await client.close(); await server.close(); });
  const projects = toolProfile({ SP_TOOL_PROFILE: 'custom', SP_TOOL_GROUPS: 'projects' });
  const { tools } = await client.listTools();
  expect(tools.filter(t => projects.has(t.name))).toMatchObject([
    { name: 'list_projects', annotations: { readOnlyHint: true, destructiveHint: false } },
  ]);
  expect(toolProfile({ SP_TOOL_PROFILE: 'custom', SP_TOOL_GROUPS: 'tasks,subtasks,planner,sync' }).has('list_projects')).toBe(false);
  for (const name of projects) {
    if (name === 'list_projects') continue;
    expect((await client.callTool({ name, arguments: {} })).structuredContent, name)
      .toMatchObject({ error: { code: 'UNKNOWN_TOOL' } });
  }
  expect(fetch).not.toHaveBeenCalled();
});

test.for(['minimal', 'standard'])('%s rejects every excluded tool before network access', async (profile, {onTestFinished}) => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(Error());
  onTestFinished(() => { fetch.mockRestore(); });
  const config = { ...env, SP_TOOL_PROFILE: profile, SP_ALLOW_DESTRUCTIVE_OPERATIONS: 'true', SP_EXCLUSIVE_WRITER: 'true' };
  const server = createServer(config);
  const client = new Client({ name: 'profiles', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  onTestFinished(async () => { await client.close(); await server.close(); });
  const catalog = (await client.listTools()).tools;
  const visible = new Set(catalog.map(t => t.name));
  expect(catalog.find(t => t.name === 'update_task')?.description).toContain('Edit only explicitly requested fields');
  const detail = catalog.find(t => t.name === 'get_task')?.description;
  expect(detail?.includes('Standalone notes are unavailable')).toBe(profile === 'minimal');
  expect(detail?.includes('repeatCfgId is only a reference')).toBe(profile === 'minimal');
  expect(catalog.find(t => t.name === 'search_tasks')?.description).toContain('Habit tracking is unavailable');
  expect(catalog.find(t => t.name === 'list_restore_points')?.description).toContain('Archived tasks cannot be found or restored');
  for (const name of ['search_tasks', 'list_projects']) {
    const description = catalog.find(t => t.name === name)?.description;
    expect(description).toContain('task archive and restoration');
    expect(description).toContain('attachments and link management');
    expect(description).toContain('boards and menu folders');
    expect(description).toContain('plugin inventory and storage');
    expect(description).toContain('habits');
    expect(description?.includes('worklogs')).toBe(profile === 'minimal');
    expect(description?.includes('recurrence rules')).toBe(profile === 'minimal');
    expect(description?.includes('standalone notes')).toBe(profile === 'minimal');
  }
  expect(visible.has('create_board')).toBe(false);
  expect(visible.has('create_project')).toBe(profile === 'standard');
  const inputs = { ...examples, ...writeExamples, ...extendedExamples };
  for (const [name, args] of Object.entries(inputs)) {
    if (visible.has(name)) continue;
    const result = await client.callTool({ name, arguments: args });
    expect(result.structuredContent, name).toMatchObject({ error: { code: 'UNKNOWN_TOOL' } });
  }
  expect(fetch).not.toHaveBeenCalled();
});

test.for(['tasks', 'tasks,workspace', 'tasks,habits', 'tasks,notes', 'tasks,archive', 'tasks,notes,archive'])('custom search guidance matches discovery for %s', async groups => {
  const server = createServer({ ...env, SP_TOOL_PROFILE: 'custom', SP_TOOL_GROUPS: groups });
  const client = new Client({ name: 'profiles', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(a);
    await client.connect(b);
    const { tools } = await client.listTools();
    const search = tools.find(t => t.name === 'search_tasks');
    const links = tools.some(t => t.name === 'add_link_attachment');
    expect(tools.find(t => t.name === 'get_task')?.description).toContain('repeatCfgId is only a reference');
    expect(search?.description?.includes('attachments and link management')).toBe(!links);
    expect(tools.find(t => t.name === 'update_task')?.description?.includes('Link attachments are unavailable')).toBe(!links);
    expect(search?.description?.includes('standalone notes')).toBe(!tools.some(t => t.name === 'list_notes'));
    expect(search?.description?.includes('task archive and restoration')).toBe(!tools.some(t => t.name === 'list_archived_tasks'));
    expect(search?.description).toContain(tools.some(t => t.name === 'list_habits')
      ? 'use list_habits' : 'Habit tracking is unavailable');
  } finally { await client.close(); await server.close(); }
});

test('custom filters discovery and direct calls before network access', async ({onTestFinished}) => {
  const fetch = vi.spyOn(globalThis,'fetch').mockRejectedValue(Error());
  onTestFinished(() => { fetch.mockRestore(); });
  const server = createServer({...env, SP_TOOL_PROFILE:'custom', SP_TOOL_GROUPS:'notes, settings'});
  const client = new Client({name:'profiles',version:'1'});
  const [a,b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  onTestFinished(async () => { await client.close(); await server.close(); });
  const names = (await client.listTools()).tools.map(t => t.name);
  expect(names).toEqual(expect.arrayContaining(['get_note','create_note','get_task_settings']));
  const examples: Record<string,Record<string,unknown>> = {...writeExamples,...extendedExamples};
  for (const [name,flow] of Object.entries(flows)) {
    expect(names).not.toContain(name);
    expect(flow.schema.safeParse(examples[name]).success,name).toBe(true);
    expect((await client.callTool({name,arguments:examples[name]})).structuredContent)
      .toMatchObject({error:{code:'UNKNOWN_TOOL'}});
  }
  for (const name of ['list_tasks','create_task','create_subtask','delete_note']) {
    expect(names).not.toContain(name);
    expect((await client.callTool({name})).isError).toBe(true);
  }
  expect(fetch).not.toHaveBeenCalled();
});

test.for([true,false])('sync-only restart blocks queued task (prepared=%s)', async (prepared,{onTestFinished}) => {
  const dir = mkdtempSync(join(tmpdir(),'profiles-'));
  onTestFinished(() => rmSync(dir,{recursive:true,force:true}));
  const config = {...env, SP_STATE_DIR:dir};
  const op = {
    id:crypto.randomUUID(), clientId:'lab', timestamp:Date.now(), schemaVersion:4,
    actionType:'[SP_ALL] Load(import) all data', entityType:'ALL', opType:'SYNC_IMPORT',
    vectorClock:{lab:1}, isPayloadEncrypted:true,
    payload:await encrypt(JSON.stringify(snapshot.parse(fixture())),env.SP_ENCRYPTION_PASSWORD),
  };
  const fetch = vi.spyOn(globalThis,'fetch').mockImplementation(async () => Response.json({
    ops:[{op,serverSeq:1,receivedAt:op.timestamp}], latestSeq:1, hasMore:false,
    snapshotVectorClock:op.vectorClock,
  }));
  onTestFinished(() => { fetch.mockRestore(); });
  const writer = connect(config);
  const original = await writer();
  await runFlow(writer,original,'prepare_task',{
    title:'Queued',projectId:'INBOX_PROJECT',expectedSeq:1,
  },false);
  const operationId = (await writer.pending())!.id;
  if (!prepared) {
    fetch.mockRejectedValueOnce(Error('lost reply'));
    await expect(runFlow(writer,original,'sync_push',{operationId},false)).rejects.toThrow();
    expect(fetch.mock.calls.filter(([,init]) => init?.method === 'POST')).toHaveLength(1);
  }
  const restart = connect({...config, SP_TOOL_PROFILE:'custom', SP_TOOL_GROUPS:'sync'});
  const base = await restart();
  fetch.mockClear();
  for (const name of ['sync_push','sync_now'] as const)
    await expect(runFlow(restart,base,name,{operationId},false)).rejects.toThrow('FORBIDDEN');
  expect(fetch).not.toHaveBeenCalled();
  expect(await writer.pending()).toMatchObject({id:operationId,prepared});
});
