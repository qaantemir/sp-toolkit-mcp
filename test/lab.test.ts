import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { commands, execute, logicalDay } from '../src/commands';
import { apply, snapshot } from '../src/state';
import { reorderProjects } from '../src/ordering';
import { runFlow } from '../src/flows';
import { afterAll, describe, expect, test, vi } from 'vitest';
import { createServer } from '../src/server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { examples, fixture, group, writeExamples, extendedExamples } from './examples';
import { connect } from '../src/client';
import { outbox } from '../src/outbox';
import { encrypt } from '../vendor/encryption';
import { callOwned, openReader } from '../scripts/mcp.mjs';
import { commandResults, flowResults, readResults } from './response-contract';
import { noteCycle, taskCycle } from './note-cycle.mjs';
import { domains } from './domains.mjs';
import { archiveAfterPreflight, cascadeRace, delayedRetry, delayedTimer, generatorRace, independentTimeRace, membershipAfterPreflight, membershipRace, timeRace, treeRace } from './races';

// Fixture producer only; never accepts a target or credentials from the environment.
describe.runIf(process.env.RUN_SP_LAB === '1')('self-hosted encrypted journal', () => {
    const url = 'http://127.0.0.1:19876';
    const password = randomUUID();
    async function seed(path: string, body: unknown, token?: string) {
      const r = await fetch(url + '/api/' + path, {
        method: 'POST',
        redirect: 'error',
        body: JSON.stringify(body),
        headers: {
          'Content-Type': 'application/json',
          ...(token && { Authorization: `Bearer ${token}` }),
        },
      });
      if (!r.ok) throw Error(`${path}: ${r.status}`);
      return r.json();
    }
    const common = { clientId: 'lab', schemaVersion: 4, isPayloadEncrypted: true };
    const secondState = fixture();
    Object.assign(secondState, {
      timeTracking: { project: {}, tag: {} },
      section: { ids: [], entities: {} },
      menuTree: { projectTree: [], tagTree: [] },
    });
    Object.assign(secondState.archiveYoung, { timeTracking: { project: {}, tag: {} } });
    secondState.tag.ids.push('TODAY');
    Object.assign(secondState.tag.entities, {
      TODAY: { id: 'TODAY', title: 'Today', taskIds: [] },
    });
    const provider = { id: 'lab-jira', issueProviderKey: 'JIRA', isEnabled: true };
    const plugin = { id: 'lab-plugin', isEnabled: false };
    const reminder = { id: 'legacy', type: 'TASK', relatedId: 't', remindAt: 4070908700000 };
    const readState = {
      ...secondState,
      issueProvider: group({ ...provider, config: 'MUST_NOT_LEAK' }),
      pluginMetadata: [{ ...plugin, name: 'MUST_NOT_LEAK' }],
      pluginUserData: ['one', 'two'].map(key => ({ id: `${plugin.id}:${key}`, data: 'MUST_NOT_LEAK' })),
      reminders: [{ ...reminder, title: 'MUST_NOT_LEAK' }],
    };

    async function read(client: Client, seq: number, name: string, args: Record<string, unknown>) {
      const r = await client.callTool({ name, arguments: args });
      expect(r.isError, name).toBe(false);
      expect(JSON.stringify(r).includes('MUST_NOT_LEAK'), name).toBe(false);
      const result = r.structuredContent as { seq: number; data: Record<string, unknown> };
      expect(result.seq, name).toBe(seq);
      return result.data;
    }

    async function compareReplay(token:string) {
      const reader=connect({SP_SYNC_URL:url,SP_SYNC_TOKEN:token,SP_ENCRYPTION_PASSWORD:password});
      let warm=await reader();
      return async (seq:number,name:string) => {
        warm=await reader(warm);
        const cold=await reader();
        expect([warm.seq,cold.seq],name).toEqual([seq,seq]);
        const stable=(state:typeof warm.state)=>JSON.stringify(state,(key,value)=>
          key==='modified' && typeof value==='number' ? 0 : value);
        expect(stable(warm.state)===stable(cold.state),name).toBe(true);
      };
    }

    async function checkReads(client: Client, writable: boolean) {
      const data: Record<string, Record<string, unknown>> = {};
      for (const [name, args] of Object.entries(examples)) {
        if (!writable) {
          const invalid = await client.callTool({ name, arguments: { ...args, unknown: true } });
          expect(invalid.structuredContent, name).toMatchObject({ error: { code: 'INVALID_PARAMS' } });
        }
        data[name] = await read(client, 1, name, args);
        expect(readResults[name as keyof typeof readResults].safeParse(data[name]).success, name).toBe(true);
      }
      const page = (...items: object[]) => ({ total: items.length, offset: 0, items });
      const projectId = 'INBOX_PROJECT', date = '2026-03-01';
      const common = { projectId, timeSpent: 1250, timeEstimate: 0, isDone: false, tagIds: ['g'] };
      const task = { ...common, id: 't', title: 'Synthetic', dueDay: date };
      const backlog = { ...common, id: 'b', title: 'Queue', dueDay: '2099-01-01', tagIds: [] };
      const old = { ...common, id: 'a', title: 'Old' };
      const project = { id: projectId, title: 'Inbox' };
      const tag = { id: 'g', title: 'Tag' };
      const note = { id: 'n', projectId };
      const rule = { id: 'r', title: 'Recurring' };
      const habit = { id: 'h', title: 'Habit' };
      const today = new Date().toLocaleDateString('sv-SE');
      const scheduled = [task, backlog];
      // The initial upload records one timestamp for both the device and the journal receipt.
      const { receivedAt } = data.get_last_sync;
      // Reproduce the four RO data projections in G8.1 row 720, including additional fields.
      if (!writable) {
        for (const name of ['sync_status', 'get_server_status', 'get_last_sync', 'get_schema_version'])
          expect(Object.values(data[name]).every(n => Number.isSafeInteger(n) && Number(n) >= 0), name).toBe(true);
      }
      expect(Number.isSafeInteger(receivedAt) && Number(receivedAt) > 0).toBe(true);
      expect(data.get_server_status).toMatchObject({
        latestSeq: 1, devicesOnline: 1, storageUsedBytes: expect.any(Number), storageQuotaBytes: expect.any(Number),
      });
      expect(data.list_restore_points).toEqual({
        restorePoints: [{ serverSeq: 1, type: 'SYNC_IMPORT', timestamp: expect.any(Number) }],
      });
      const expected: Record<Exclude<keyof typeof examples, 'get_server_status' | 'list_restore_points'>, object> = {
        list_devices: { devices: [{ clientId: 'lab', lastSeenAt: receivedAt }] },
        get_last_sync: { seq: 1, receivedAt },
        list_tasks: page(task),
        get_task: { ...task, subTaskIds: [] },
        list_link_attachments: page(),
        list_issue_providers: page(provider),
        list_plugins: page(plugin),
        get_plugin_storage_stats: { entries: 2, plugins: 1 },
        list_reminders: page(),
        list_legacy_reminders: page(reminder),
        search_tasks: page(task),
        get_today: { ...page(...scheduled.filter(t => t.dueDay === today)), today },
        get_inbox: page(task),
        get_overdue: { ...page(...scheduled.filter(t => t.dueDay < today)), today },
        get_upcoming: { ...page(...scheduled.filter(t => t.dueDay > today)), today },
        get_planner: { ...page(task), today },
        list_projects: page(project),
        list_menu: page(),
        list_boards: page(),
        list_sections: page(),
        get_project: { ...project, main: 1, backlog: 1 },
        get_project_tasks: page(task),
        get_project_backlog: page(backlog),
        list_tags: page(tag, { id: 'TODAY', title: 'Today' }),
        get_tag: tag,
        get_tasks_by_tag: page(task),
        list_notes: page(note),
        get_note: { ...note, content: 'Note' },
        search_notes: page(note),
        list_recurring_tasks: page(rule),
        get_recurrence: { ...rule, repeatEvery: 1 },
        list_habits: page(habit),
        get_habit: { ...habit, isTrackStreaks: false },
        get_habit_history: page({ date, value: 3 }),
        get_habit_streak: { streak: 0 },
        list_archived_tasks: page(old),
        get_archived_task: { ...old, subTaskIds: [] },
        search_archive: page(old),
        get_time_spent: { ms: 1250 },
        get_worklog: page(...['t', 'b', 'a'].map(taskId => ({ date, taskId, ms: 1250 }))),
        get_work_sessions: page(),
        get_daily_stats: { entries: 3, ms: 3750 },
        get_metric: { metric: null },
        get_task_settings: { misc: { startOfNextDayTime: '00:00' }, tasks: { isMarkdownFormattingInNotesEnabled: true } },
        get_project_stats: { entries: 3, ms: 3750 },
        get_tag_stats: { entries: 2, ms: 2500 },
        sync_status: { seq: 1, tasks: 2, tags: 2, projects: 1, ...(writable && { pending: [] }) },
        sync_pull: { seq: 1 },
        validate_state: { valid: true, scope: 'active-links-and-archive-ids' },
        get_schema_version: { schemaVersion: 4 },
      };
      for (const [name, value] of Object.entries(expected))
        expect(isDeepStrictEqual(data[name], value), name).toBe(true);
      const rebuilt = await read(client, 1, 'get_task', examples.get_task);
      expect(isDeepStrictEqual(rebuilt, expected.get_task), 'sync_pull rebuild').toBe(true);
      if (!writable) {
        // Check the entire public projection again against a fresh replay, not just its cursor.
        await read(client,1,'sync_pull',{rebuild:true});
        for (const [name,args] of Object.entries(examples)) {
          const cold=await read(client,1,name,args);
          expect(isDeepStrictEqual(data[name],cold),name).toBe(true);
        }
      }
    }

    async function checkTask(client: Client, seq: number, name: string, id: string, run: string) {
      if (name === 'delete_task') {
        const missing = await client.callTool({ name: 'get_task', arguments: { id } });
        expect(missing.isError).toBe(true);
        expect(missing.structuredContent).toEqual({ error: { code: 'NOT_FOUND' }, lastAcceptedSeq: seq });
        const inbox = await read(client, seq, 'get_inbox', {});
        expect(inbox.total === 1 && (inbox.items as { id: string }[])[0]?.id === 't', name).toBe(true);
        return;
      }
      const t = await read(client, seq, 'get_task', { id });
      const done = name === 'complete_task';
      expect(t.id === id && t.projectId === 'INBOX_PROJECT' &&
        t.title === run + (name === 'create_task' ? 'Synthetic' : 'Edited') &&
        t.isDone === done && (done ? Number(t.doneOn) > 0 : t.doneOn == null) &&
        t.dueWithTime === (name === 'schedule_task' ? writeExamples.schedule_task.dueWithTime : undefined) &&
        t.dueDay == null && t.remindAt == null &&
        t.timeSpent === (name === 'add_time_spent' ? writeExamples.add_time_spent.duration : 0), name).toBe(true);
    }

    async function seededAccount(state:object=secondState) {
      const account = await seed('test/create-user', {
        email: `${randomUUID()}@example.org`,
        password: randomUUID(),
      });
      await seed(
        'sync/snapshot',
        {
          ...common,
          reason: 'initial',
          vectorClock: { lab: 1 },
          state: await encrypt(JSON.stringify(state), password),
        },
        account.token,
      );
      return account;
    }

    test.for(['plan_for_day','update_work_session','update_task'] as const)(
      'competing %s replacements retain only the accepted value on both peers and cold replay',
      async (name,{onTestFinished})=>{
        const dir=mkdtempSync(join(tmpdir(),'sp-replace-'));
        onTestFinished(()=>rmSync(dir,{recursive:true,force:true}));
        for (const first of [0,1]) {
          const env={SP_STATE_DIR:dir,SP_SYNC_URL:url,SP_SYNC_TOKEN:(await seededAccount()).token,
            SP_ENCRYPTION_PASSWORD:password,SP_MODE:'read-write',SP_ALLOW_DESTRUCTIVE_OPERATIONS:'true'};
          const writers=[0,1].map(()=>connect({...env,SP_CLIENT_ID:randomUUID()}));
          const bases=await Promise.all(writers.map(w=>w()));
          const queued=await Promise.all(writers.map((writer,i)=>{
            const input={expectedSeq:1,...(name==='plan_for_day'?{id:'t',date:`2099-04-0${i+1}`}:
              name==='update_task'?{id:'t',title:`edit ${i}`}:
                {id:'INBOX_PROJECT',contextType:'PROJECT',date:'2026-03-01',breakCount:i+1})};
            const change=commands[name].prepare(bases[i].state,input);
            return writer.prepare(bases[i],change,{name,input},
              apply(structuredClone(bases[i].state),change,change.payload));
          }));
          const accepted=await queued[first].submit();
          await accepted.confirm();
          await expect(queued[1-first].submit()).rejects.toThrow('CONFLICT');
          const cold=connect({SP_SYNC_URL:url,SP_SYNC_TOKEN:env.SP_SYNC_TOKEN,SP_ENCRYPTION_PASSWORD:password});
          for (const cursor of [await writers[0](bases[0]),await writers[1](bases[1]),await cold()]) {
            expect(cursor.seq).toBe(2);
            expect(cursor.seen.has(queued[first].id)).toBe(true);
            expect(cursor.seen.has(queued[1-first].id)).toBe(false);
            if (name==='plan_for_day') {
              const date=`2099-04-0${first+1}`;
              expect(cursor.state.task.entities.t.dueDay).toBe(date);
              expect(cursor.state.planner).toHaveProperty(['days',date],['t']);
              expect(cursor.state.planner).not.toHaveProperty(['days',`2099-04-0${2-first}`]);
            } else if (name==='update_task') expect(cursor.state.task.entities.t.title).toBe(`edit ${first}`);
            else expect(cursor.state.timeTracking).toMatchObject({project:{INBOX_PROJECT:{'2026-03-01':{b:first+1}}}});
          }
        }
      });

    test.for(['archive_project', 'complete_project'] as const)('project race: %s', {timeout:30000}, async (name, {onTestFinished}) => {
      const dir = mkdtempSync(join(tmpdir(), 'sp-project-race-'));
      onTestFinished(() => rmSync(dir, {recursive:true, force:true}));
      for (const taskFirst of [true, false]) {
      const config = {
        SP_STATE_DIR:dir, SP_SYNC_URL:url, SP_SYNC_TOKEN:(await seededAccount()).token,
        SP_ENCRYPTION_PASSWORD:password, SP_CLIENT_ID:randomUUID(), SP_MODE:'read-write',
      };
      const writer = connect(config);
      const peer = connect({...config, SP_CLIENT_ID:randomUUID()});
      const start = await writer();
      const {next: base, data} = await execute(writer, start, 'create_project',
        {title:randomUUID(), expectedSeq:start.seq}, false);
      const id = data.id!;
      const peerBase = await peer();
      const title = randomUUID();
      const add = () => execute(peer, peerBase, 'create_task', {title, projectId:id, expectedSeq:base.seq}, false);
      const change = () => execute(writer, base, name, {id, expectedSeq:base.seq}, false);
      const [first, second] = taskFirst ? [add, change] : [change, add];
      await first();
      const cache = {...config, SP_CLIENT_ID:randomUUID(), SP_CHECKPOINT_DIR:mkdtempSync(join(dir,'cache-'))};
      await connect(cache)();
      await expect(second()).rejects.toThrow('APPLIED_REFRESH');
      const cold = await connect(config)();
      expect(cold.seq).toBe(base.seq + 2);
      const p = cold.state.project.entities[id];
      expect(p).toMatchObject({isArchived:true, isDone:name === 'complete_project'});
      expect(p.taskIds).toHaveLength(1);
      expect(cold.state.task.entities[p.taskIds![0]]).toMatchObject({title, projectId:id, isDone:false});
      const restart = connect(cache);
      const restored = await restart();
      expect(restart.checkpointStatus()).toBe('restored');
      expect(restored.state.project.entities[id]).toEqual(p);
      expect(restored.clock).toEqual(cold.clock);
      expect(await writer.pending()).toBeUndefined();
      expect(await peer.pending()).toBeUndefined();
      }
    });

    test('concurrent tree membership, independent balances and delayed stop', {timeout:60000},async({onTestFinished})=>{
      const dir=mkdtempSync(join(tmpdir(),'sp-races-'));
      onTestFinished(()=>rmSync(dir,{recursive:true,force:true}));
      const isolated=async()=>({
        SP_STATE_DIR:dir,SP_SYNC_URL:url,SP_SYNC_TOKEN:(await seededAccount()).token,
        SP_ENCRYPTION_PASSWORD:password,SP_CLIENT_ID:randomUUID(),SP_MODE:'read-write',
        SP_ALLOW_DESTRUCTIVE_OPERATIONS:'true',SP_EXCLUSIVE_WRITER:'true',
      });
      for (const first of [true,false]) {
        await membershipRace(await isolated(),first);
        await membershipAfterPreflight(await isolated(),first);
        await archiveAfterPreflight(await isolated(),first);
        for (const round of [true,false]) await independentTimeRace(await isolated(),round,first);
      }
      await delayedTimer(await isolated());
    });

    test('migration, SDK and recovery', { timeout: 60000 }, async ({ onTestFinished }) => {
    const { token } = await seed('test/create-user', {
      email: `${randomUUID()}@example.org`,
      password: randomUUID(),
    });
    const pull = connect({
      SP_SYNC_URL: url,
      SP_ENCRYPTION_PASSWORD: password,
      SP_SYNC_TOKEN: token,
    });
    await expect(
      connect({
        SP_SYNC_URL: url,
        SP_ENCRYPTION_PASSWORD: password,
        SP_SYNC_TOKEN: randomUUID(),
      })(),
    ).rejects.toThrow('AUTH');
    const data = {
      task: {
        ids: ['t'],
        entities: { t: { id: 't', title: 'Synthetic', projectId: 'p', tagIds: ['g'] } },
      },
      project: { ids: ['p'], entities: { p: { id: 'p', title: 'Project' } } },
      tag: { ids: ['g'], entities: { g: { id: 'g', title: 'Tag' } } },
    };
    const legacy = { ...data, globalConfig: { misc: { isTurnOffMarkdown: true }, idle: {} } };
    await seed(
      'sync/snapshot',
      {
        ...common,
        schemaVersion: 1,
        reason: 'initial',
        vectorClock: { lab: 1 },
        state: await encrypt(JSON.stringify(legacy), password),
      },
      token,
    );
    const initial = await pull();
    const cacheDir = mkdtempSync(join(tmpdir(), 'sp-lab-cache-'));
    onTestFinished(() => rmSync(cacheDir, { recursive: true, force: true }));
    const cached = () => connect({ SP_SYNC_URL: url, SP_ENCRYPTION_PASSWORD: password,
      SP_SYNC_TOKEN: token, SP_CHECKPOINT_DIR: cacheDir });
    expect(await cached()()).toEqual(initial);
    await expect(
      connect({ SP_SYNC_URL: url, SP_ENCRYPTION_PASSWORD: randomUUID(), SP_SYNC_TOKEN: token })(),
    ).rejects.toThrow('DECRYPT');
    expect(initial.state).toEqual({
      ...data,
      globalConfig: {
        misc: {},
        tasks: { isMarkdownFormattingInNotesEnabled: false },
        idle: { isSuppressIdleDuringFocusMode: false },
      },
    });
    await seed(
      'sync/ops',
      {
        clientId: 'lab',
        lastKnownServerSeq: initial.seq,
        ops: [
          {
            ...common,
            schemaVersion: 1,
            id: randomUUID(),
            timestamp: Date.now(),
            vectorClock: { lab: 2 },
            actionType: '[Global Config] Update Global Config Section',
            opType: 'UPD',
            entityType: 'GLOBAL_CONFIG',
            entityId: 'misc',
            entityIds: ['misc'],
            payload: await encrypt(JSON.stringify({
              actionPayload:{sectionKey:'misc',sectionCfg:{isDisableAnimations:true,taskNotesTpl:'lab'}},
              entityChanges:[],
            }),password),
          },
          {
            ...common,
            schemaVersion: 3,
            id: randomUUID(),
            timestamp: Date.now(),
            vectorClock: { lab: 3 },
            actionType: '[Task] Update Task Ui',
            opType: 'UPD',
            entityType: 'TASK',
            entityId: 't',
            payload: await encrypt(
              JSON.stringify({
                actionPayload: { task: { id: 't', changes: { _hideSubTasksMode: 2 } } },
                entityChanges: [],
              }),
              password,
            ),
          },
        ],
      },
      token,
    );
    const updated = await pull(initial);
    expect(updated.seq).toBe(3);
    for (let i = 0; i < 2; i++) {
      const restarted = cached();
      expect(await restarted()).toEqual(updated);
      expect(restarted.checkpointStatus()).toBe('restored');
    }
    expect(updated.state.globalConfig).toMatchObject({
      misc:{isDisableAnimations:true},tasks:{isMarkdownFormattingInNotesEnabled:false,notesTemplate:'lab'},
    });
    expect(updated.state.task.entities.t._hideSubTasksMode).toBe(2);
    expect(await pull()).toEqual(updated);
    // Same-state causal repair on the synthetic loopback account only. No reset.
    const repair = await seed(
      'sync/snapshot',
      {
        ...common,
        reason: 'recovery',
        snapshotOpType: 'REPAIR',
        opId: randomUUID(),
        repairBaseServerSeq: updated.seq,
        vectorClock: { lab: 4 },
        state: await encrypt(JSON.stringify(updated.state), password),
      },
      token,
    );
    expect(repair).toMatchObject({ accepted: true, serverSeq: updated.seq + 1 });
    const rebuilt = await pull();
    expect(rebuilt.seq).toBe(updated.seq + 1);
    expect(rebuilt.state).toEqual(updated.state);
    expect(rebuilt.clock.lab).toBe(4);
    // The full-state boundaries are visible, but SP cannot reconstruct encrypted history server-side.
    const history = await openReader(url, token, password, process.env.SP_LAB_ENTRY);
    try {
      const points = await history.callTool({ name:'list_restore_points', arguments:{} });
      expect(points.structuredContent).toMatchObject({
        seq:4, data:{restorePoints:[{serverSeq:4,type:'REPAIR'},{serverSeq:1,type:'SYNC_IMPORT'}]},
      });
      const restored = await fetch(`${url}/api/sync/restore/3`, {
        headers:{Authorization:`Bearer ${token}`}, redirect:'error', signal:AbortSignal.timeout(15000),
      });
      expect(restored.status).toBe(400);
      expect((await restored.json()).errorCode).toBe('ENCRYPTED_OPS_NOT_SUPPORTED');
    } finally { await history.close(); }
    const second = await seededAccount(readState);
    const client = await openReader(url, second.token, password, process.env.SP_LAB_ENTRY);
    try {
      await checkReads(client, false);
    } finally {
      await client.close();
    }
    const restricted = await openReader(
      url,
      second.token,
      password,
      process.env.SP_LAB_ENTRY,
      randomUUID(),
    );
    try {
      for (const [name, args, code] of [
        ['delete_note', { id: 'n', expectedSeq: 1 }, 'FORBIDDEN'],
        [
          'create_note',
          { projectId: 'INBOX_PROJECT', content: 'test', expectedSeq: 2 },
          'CONFLICT',
        ],
        ['update_note', { id: 'missing', content: 'test', expectedSeq: 1 }, 'NOT_FOUND'],
      ] as const) {
        const r = await restricted.callTool({ name, arguments: args });
        expect(r.structuredContent).toMatchObject({ error: { code } });
      }
      const compare=await compareReplay(second.token);
      await noteCycle(url, second.token, password, 'INBOX_PROJECT', 1, compare, process.env.SP_LAB_ENTRY);
      await taskCycle(url, second.token, password, 4, async(seq:number,name:string,id:string,run:string)=>{
        await checkTask(restricted,seq,name,id,run);
        await compare(seq,name);
      }, process.env.SP_LAB_ENTRY);
    } finally {
      await restricted.close();
    }
    const mcp = createServer({
      SP_SYNC_URL: url,
      SP_SYNC_TOKEN: second.token,
      SP_ENCRYPTION_PASSWORD: password,
      SP_MODE: 'read-write',
      SP_CLIENT_ID: randomUUID(),
      SP_ALLOW_DESTRUCTIVE_OPERATIONS: 'true',
      SP_EXCLUSIVE_WRITER: 'true',
    });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const peer = new Client({ name: 'recovery', version: '1' });
    await mcp.connect(a);
    await peer.connect(b);
    const realFetch = globalThis.fetch;
    let posts = 0;
    const intercepted = vi.spyOn(globalThis, 'fetch').mockImplementation(async (resource, init) => {
      const r = await realFetch(resource, init);
      if (init?.method === 'POST' && ++posts === 1) {
        await r.arrayBuffer();
        throw Error('LOST_RESPONSE');
      }
      return r;
    });
    try {
      expect((await peer.listTools()).tools).toHaveLength(
        Object.keys({ ...examples, ...writeExamples, ...extendedExamples }).length,
      );
      const run = randomUUID();
      const registry = new Map<string, string>();
      let seq = 12;
      const projectId = 'INBOX_PROJECT';
      const initialNotes = await read(peer, seq, 'list_notes', { projectId });
      for (const [name, example] of Object.entries(writeExamples)) {
        const key = name.endsWith('_note') ? 'note' : 'task';
        const args: Record<string, unknown> = { ...example, expectedSeq: seq };
        if ('id' in args) args.id = registry.get(key);
        for (const field of ['title', 'content'])
          if (field in args) args[field] = run + args[field];
        if (name === 'delete_task') {
          const before = posts;
          const denied = await peer.callTool({ name, arguments: args });
          expect(denied.structuredContent).toMatchObject({ error: { code: 'CONFIRMATION_REQUIRED' } });
          const preview = await read(peer, seq, name, { ...args, dryRun: true });
          const swapped = await peer.callTool({ name, arguments: {
            ...args, title: 'substituted', confirmationId: preview.confirmationId,
          } });
          expect(swapped.structuredContent).toMatchObject({ error: { code: 'CONFIRMATION_REQUIRED' } });
          expect(posts).toBe(before);
        }
        const r = await callOwned(peer, { name, arguments: args }, new Set(registry.values()));
        expect(r.structuredContent).toMatchObject({
          seq: ++seq,
          data: { status: 'confirmed', id: expect.any(String) },
        });
        const { id } = (r.structuredContent as { data: { id: string } }).data;
        if (name.startsWith('create_')) registry.set(key, id);
        expect(id).toBe(registry.get(key));
        if (key === 'task') await checkTask(peer, seq, name, id, run);
        else if (name === 'delete_note') {
          const missing = await peer.callTool({ name: 'get_note', arguments: { id } });
          expect(missing.isError).toBe(true);
          expect(missing.structuredContent).toEqual({ error: { code: 'NOT_FOUND' }, lastAcceptedSeq: seq });
          const notes = await read(peer, seq, 'list_notes', { projectId });
          expect(isDeepStrictEqual(notes, initialNotes), name).toBe(true);
        } else {
          const n = await read(peer, seq, 'get_note', { id });
          expect(n.id === id && n.projectId === projectId && n.content === args.content, name).toBe(true);
        }
      }
      expect(posts).toBe(11);
    } finally {
      intercepted.mockRestore();
      await peer.close();
      await mcp.close();
    }
    const dir = mkdtempSync(join(tmpdir(), 'sp-restart-'));
    const config = {
      SP_STATE_DIR: dir,
      SP_SYNC_URL: url,
      SP_SYNC_TOKEN: second.token,
      SP_ENCRYPTION_PASSWORD: password,
      SP_CLIENT_ID: randomUUID(),
      SP_MODE: 'read-write',
      SP_ALLOW_DESTRUCTIVE_OPERATIONS: 'true',
      SP_EXCLUSIVE_WRITER: 'true',
    };
    try {
      const first = connect(config);
      const isolated = async () => ({...config, SP_SYNC_TOKEN:(await seededAccount()).token, SP_CLIENT_ID:randomUUID()});
      await generatorRace(await isolated());
      for (const id of ['b','t'] as const) await delayedRetry(await isolated(),id);
      for (const deleteFirst of [true,false]) await cascadeRace(await isolated(),deleteFirst);
      for (const name of ['round_time_spent','update_worklog'] as const) await timeRace(await isolated(),name);
      const skewed = connect(await isolated());
      const startSkewed = await skewed();
      const clock = vi.spyOn(Date,'now').mockReturnValue(Date.now()+120000);
      try {
        const result = await execute(skewed,startSkewed,'update_task',{id:'t',notes:'skew',expectedSeq:1},true);
        expect(result.next.state.task.entities.t.notes).toBe('skew');
        expect(await skewed.pending()).toBeUndefined();
      } finally {
        clock.mockRestore();
      }
      const historical = snapshot.parse(secondState);
      const today = logicalDay(historical).today;
      const yesterday = new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
      const source = historical.task.entities.t;
      source.title = `SP-LAB-${randomUUID()}`;
      source.dueDay = yesterday;
      source.created = new Date(yesterday+'T12:00:00').getTime();
      historical.planner = {days:{[yesterday]:['t'],'2099-01-01':['b']}};
      const past = await seededAccount(historical);
      await generatorRace({...config,SP_SYNC_TOKEN:past.token,SP_CLIENT_ID:randomUUID()},source.id);
      for (const moveFirst of [true,false]) await treeRace(await isolated(),moveFirst);
      // Only a same-state, causal REPAIR on this disposable loopback account.
      // Test both a never-sent head and a confirmed POST before local settlement.
      for (const sent of [false,true]) {
        const cfg = await isolated();
        const writer = connect(cfg);
        const cursor = await writer();
        const input = {title:`SP-LAB-${randomUUID()}`, projectId:'INBOX_PROJECT', expectedSeq:cursor.seq};
        const change = commands.create_task.prepare(cursor.state,input);
        const prepared = await writer.prepare(cursor, change, {name:'create_task',input},
          apply(structuredClone(cursor.state),change,change.payload),undefined,!sent);
        const beforeRepair = sent ? (await prepared.submit()).next : cursor;
        const receipt = await seed('sync/snapshot',{
          ...common,reason:'recovery',snapshotOpType:'REPAIR',opId:randomUUID(),
          repairBaseServerSeq:beforeRepair.seq,
          vectorClock:{...beforeRepair.clock,lab:beforeRepair.clock.lab+1},
          state:await encrypt(JSON.stringify(beforeRepair.state),password),
        },cfg.SP_SYNC_TOKEN);
        expect(receipt).toMatchObject({accepted:true,serverSeq:beforeRepair.seq+1});
        const restarted = connect(cfg);
        const repaired = await restarted();
        expect(repaired.state).toEqual(beforeRepair.state);
        expect((await writer(beforeRepair)).seq).toBe(repaired.seq);
        const request = {operationId:prepared.id};
        if (sent) {
          await expect(runFlow(restarted,repaired,'sync_push',request,true)).rejects.toThrow('APPLIED_REFRESH');
        } else {
          await runFlow(restarted,repaired,'rebase_prepared_task',{...request,expectedSeq:repaired.seq},true);
          await runFlow(restarted,repaired,'sync_push',request,true);
        }
        expect(await restarted.pending()).toBeUndefined();
        const cold = await connect(cfg)();
        expect(cold.seq).toBe(3);
        expect(cold.state.task.ids.filter(k => cold.state.task.entities[k].title === input.title)).toEqual([change.entityId]);
      }
      const race = {
        ...config,
        SP_SYNC_TOKEN: (await seededAccount()).token,
        SP_CLIENT_ID: randomUUID(),
      };
      const author = connect(race);
      const start = await author();
      const input = { projectId: 'INBOX_PROJECT', content: randomUUID(), expectedSeq: start.seq };
      const note = commands.create_note.prepare(start.state, input);
      const queued = await author.prepare(
        start,
        note,
        { name: 'create_note', input },
        apply(structuredClone(start.state), note, note.payload),
      );
      const peerMenu = connect({ ...race, SP_CLIENT_ID: randomUUID() });
      const peerStart = await peerMenu();
      const menu = reorderProjects(peerStart.state, ['INBOX_PROJECT']);
      const changed = await peerMenu.send(
        peerStart,
        menu,
        { name: 'reorder_projects', input: {} },
        apply(structuredClone(peerStart.state), menu, menu.payload),
      );
      await changed.confirm();
      await expect(queued.submit()).rejects.toThrow('APPLIED_REFRESH');
      expect(await author.pending()).toBeUndefined();
      const merged = await author();
      expect(merged.state.menuTree).toEqual(changed.next.state.menuTree);
      expect(merged.state.note?.entities[note.entityId]?.content).toBe(input.content);
      // Both devices prepare from the same revision; the server must arbitrate the race.
      for (const [winner, loser] of [
        ['delete_task', 'update_task'],
        ['update_task', 'delete_task'],
        ['delete_task', 'add_tag_to_task'],
        ['add_tag_to_task', 'delete_task'],
      ] as const) {
        const account = { ...config, SP_SYNC_TOKEN: (await seededAccount()).token };
        const left = connect({ ...account, SP_CLIENT_ID: randomUUID() });
        const right = connect({ ...account, SP_CLIENT_ID: randomUUID() });
        const title = `SP-LAB-${randomUUID()}`;
        const created = await execute(
          left,
          await left(),
          'create_task',
          { title, expectedSeq: 1, projectId: 'INBOX_PROJECT' },
          true,
        );
        const id = created.data.id!;
        const stale = await right();
        const argsFor = (name: string) => ({
          id,
          expectedSeq: stale.seq,
          ...(name === 'add_tag_to_task'
            ? { tagId: 'g' }
            : { title: name === 'delete_task' ? title : title + ' edited' }),
        });
        const input = argsFor(loser);
        const change = commands[loser].prepare(stale.state, input);
        const pending = await right.prepare(
          stale,
          change,
          { name: loser, input },
          apply(structuredClone(stale.state), change, change.payload),
        );
        const accepted = await execute(left, created.next, winner, argsFor(winner), true);
        await expect(pending.submit()).rejects.toThrow('CONFLICT');
        expect(await right.pending()).toBeUndefined();
        const cold = await right();
        expect(cold.seq).toBe(accepted.next.seq);
        expect(cold.state.task.entities[id]?.title).toBe(
          winner === 'delete_task'
            ? undefined
            : winner === 'update_task'
              ? title + ' edited'
              : title,
        );
        expect(cold.state.task.entities[id]?.tagIds ?? []).toEqual(
          winner === 'add_tag_to_task' ? ['g'] : [],
        );
        expect(cold.state.tag.entities.g.taskIds?.includes(id)).toBe(winner === 'add_tag_to_task');
        expect(cold.state.project.entities.INBOX_PROJECT.taskIds?.includes(id)).toBe(
          winner !== 'delete_task',
        );
      }
      const before = await first();
      const args = {
        projectId: 'INBOX_PROJECT',
        content: `SP-LAB-${randomUUID()}`,
        expectedSeq: before.seq,
      };
      const network = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(Error('OFFLINE'));
      try {
        await expect(execute(first, before, 'create_note', args, true)).rejects.toThrow(
          'UNCONFIRMED',
        );
      } finally {
        network.mockRestore();
      }
      const saved = await first.pending();
      expect(saved?.id).toBeTruthy();
      const bytes = readFileSync(join(dir, 'pending.sqlite'));
      for (const value of [password, second.token, args.content, saved!.id])
        expect(bytes.includes(value)).toBe(false);
      await expect(connect({ ...config, SP_SYNC_TOKEN: randomUUID() }).pending()).rejects.toThrow(
        'OUTBOX',
      );
      const secondProcess = connect(config);
      const fresh = await secondProcess();
      await expect(
        execute(secondProcess, fresh, 'create_note', { ...args, content: 'other' }, true),
      ).rejects.toThrow('PENDING');
      const drop = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementationOnce(realFetch)
        .mockRejectedValueOnce(Error('OFFLINE'));
      try {
        await expect(execute(secondProcess, fresh, 'create_note', args, true)).rejects.toThrow(
          'UNCONFIRMED',
        );
      } finally {
        drop.mockRestore();
      }
      const third = connect(config);
      const observed = await third();
      expect(observed.seq).toBe(before.seq + 1);
      const result = await execute(third, observed, 'create_note', args, true);
      expect(result.data.operationId).toBe(saved!.id);
      expect(await third.pending()).toBeUndefined();
      const id = result.data.id!;
      expect(observed.state.note?.entities[id]?.content).toBe(args.content);
      const removed = await execute(
        third,
        observed,
        'delete_note',
        { id, expectedSeq: observed.seq },
        true,
      );
      expect(removed.next.state.note?.entities[id]).toBeUndefined();
      const laterArgs = { ...args, expectedSeq: removed.next.seq };
      const interrupted = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementationOnce(realFetch)
        .mockRejectedValueOnce(Error('OFFLINE'));
      try {
        await expect(execute(third, removed.next, 'create_note', laterArgs, true)).rejects.toThrow(
          'UNCONFIRMED',
        );
      } finally {
        interrupted.mockRestore();
      }
      const savedLater = await third.pending();
      const other = connect({ ...config, SP_CLIENT_ID: randomUUID() });
      const otherBase = await other();
      const otherNote = await execute(
        other,
        otherBase,
        'create_note',
        { ...args, expectedSeq: otherBase.seq },
        true,
      );
      const restarted = connect(config);
      const box = outbox(config, `${url}/api/sync/ops`);
      const original = (await box.load())!;
      const altered = await box.replace(original.sealed, { ...original.value, outcome: 'wrong' });
      const caughtUp = await restarted();
      await expect(execute(restarted, caughtUp, 'create_note', laterArgs, true)).rejects.toThrow(
        'UNCONFIRMED',
      );
      expect((await restarted.pending())?.id).toBe(savedLater!.id);
      await box.replace(altered, original.value);
      await expect(execute(restarted, caughtUp, 'create_note', laterArgs, true)).rejects.toThrow(
        'APPLIED_REFRESH',
      );
      expect(await restarted.pending()).toBeUndefined();
      let cleanup = caughtUp;
      for (const owned of [savedLater!.entityId!, otherNote.data.id!]) {
        expect(cleanup.state.note?.entities[owned]?.content).toBe(args.content);
        cleanup = (
          await execute(
            restarted,
            cleanup,
            'delete_note',
            { id: owned, expectedSeq: cleanup.seq },
            true,
          )
        ).next;
      }
      const refused = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async (_, init) => {
        const request = JSON.parse(String(init?.body));
        return Response.json({
          results: [{ opId: request.ops[0].id, accepted: false, errorCode: 'VALIDATION' }],
          latestSeq: cleanup.seq,
        });
      });
      try {
        await expect(
          execute(restarted, cleanup, 'create_note', { ...args, expectedSeq: cleanup.seq }, true),
        ).rejects.toThrow('REJECTED');
        expect(await restarted.pending()).toBeUndefined();
      } finally {
        refused.mockRestore();
      }
      const batchItems = ['one', 'two', 'three'].map((k) => ({
        projectId: 'INBOX_PROJECT',
        title: `SP-LAB-${randomUUID()}-${k}`,
      }));
      let submitted = 0;
      const batchServer = createServer(config);
      const [batchTransport, batchRemote] = InMemoryTransport.createLinkedPair();
      const batchClient = new Client({ name: 'partial', version: '1' });
      await batchServer.connect(batchTransport);
      await batchClient.connect(batchRemote);
      const partial = vi.spyOn(globalThis, 'fetch').mockImplementation(async (resource, init) => {
        if (init?.method === 'POST' && ++submitted === 2) throw Error('OFFLINE');
        return realFetch(resource, init);
      });
      try {
        const result = await batchClient.callTool({
          name: 'batch_create_tasks',
          arguments: { expectedSeq: cleanup.seq, items: batchItems },
        });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
          lastAcceptedSeq: cleanup.seq + 1,
          error: { code: 'UNCONFIRMED' },
          data: {
            status: 'partial',
            failedIndex: 1,
            unattempted: 1,
            results: [{ status: 'confirmed' }],
          },
        });
        expect(
          (await batchClient.callTool({ name: 'get_pending_operations' })).structuredContent,
        ).toMatchObject({ data: { total: 1 } });
        expect(
          (await batchClient.callTool({ name: 'create_task' })).structuredContent,
        ).toMatchObject({ error: { code: 'INVALID_PARAMS' } });
        expect(submitted).toBe(2);
      } finally {
        partial.mockRestore();
        await batchClient.close();
        await batchServer.close();
      }
      const recovery = connect(config);
      const prefix = await recovery();
      const head = await recovery.pending();
      expect(prefix.seq).toBe(cleanup.seq + 1);
      await expect(
        runFlow(recovery, prefix, 'sync_push', { operationId: randomUUID() }, true),
      ).rejects.toThrow('NOT_FOUND');
      const pushed = await runFlow(recovery, prefix, 'sync_push', { operationId: head!.id }, true);
      expect(pushed.next.seq).toBe(cleanup.seq + 2);
      const restored = Object.values(pushed.next.state.task.entities).filter((t) =>
        batchItems.some((i) => i.title === t.title),
      );
      expect(restored.map((t) => t.title).sort()).toEqual(
        batchItems
          .slice(0, 2)
          .map((i) => i.title)
          .sort(),
      );
      const deletion = {
        expectedSeq: pushed.next.seq,
        items: restored.map(({ id, title }) => ({ id, title })),
      };
      await expect(
        runFlow(recovery, pushed.next, 'batch_delete_tasks', deletion, false),
      ).rejects.toThrow('FORBIDDEN');
      const end = await runFlow(recovery, pushed.next, 'batch_delete_tasks', deletion, true);
      expect(end.next.state.task.ids).toEqual(cleanup.state.task.ids);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    for (const [jwt, pw, code] of [
      [randomUUID(), password, 'AUTH'],
      [token, randomUUID(), 'DECRYPT'],
    ]) {
      const invalid = await openReader(url, jwt, pw, process.env.SP_LAB_ENTRY);
      try {
        const r = await invalid.callTool({ name: 'sync_status' });
        expect(r.structuredContent).toEqual({ error: { code }, lastAcceptedSeq: null });
      } finally {
        await invalid.close();
      }
    }
    });

    // Keep each isolated fixture below SP's 100 uploads/minute/account.
    const groups = ['core', 'extended', 'menus', 'workspace', 'calendar', 'extras', 'archive-tracking'];
    const stdioTools = new Set<string>(), sdkTools = new Set<string>();
    let completed = 0;
    afterAll(() => {
      if (completed !== groups.length) return; // Filtered runs give no catalog-wide evidence.
      for (const covered of process.env.SP_LAB_ENTRY ? [stdioTools] : [stdioTools,sdkTools])
        expect(Object.keys(extendedExamples).filter(name => !covered.has(name))).toEqual([]);
    });
    test.for(groups)(
      'stdio and SDK: %s', { timeout: 60000 }, async group => {
        const account = await seededAccount();
        await domains(url, account.token, password, 1, await compareReplay(account.token), process.env.SP_LAB_ENTRY, false, group, undefined, stdioTools);
        completed++;
        if (process.env.SP_LAB_ENTRY) return;
        const contract = await seededAccount(group === 'menus' ? readState : secondState);
        const local = createServer({
          SP_SYNC_URL: url,
          SP_SYNC_TOKEN: contract.token,
          SP_ENCRYPTION_PASSWORD: password,
          SP_MODE: 'read-write',
          SP_CLIENT_ID: randomUUID(),
          SP_ALLOW_DESTRUCTIVE_OPERATIONS: 'true',
          SP_EXCLUSIVE_WRITER: 'true',
        });
        const [transport, remote] = InMemoryTransport.createLinkedPair();
        const sdk = new Client({ name: 'contract', version: '1' });
        await local.connect(transport);
        await sdk.connect(remote);
        try {
          expect((await sdk.callTool({ name: 'list_devices' })).structuredContent).toMatchObject({
            data: { devices: expect.any(Array) },
          });
          expect(
            (await sdk.callTool({ name: 'list_devices', arguments: { unexpected: 1 } }))
              .structuredContent,
          ).toMatchObject({ error: { code: 'INVALID_PARAMS' } });
          if (group === 'menus') await checkReads(sdk, true);
          const checked = {
            close: () => sdk.close(),
            async callTool(request: Parameters<Client['callTool']>[0]) {
              const result = await sdk.callTool(request);
              const name = request.name;
              const content = result.structuredContent as { data?: unknown } | undefined;
              if (!result.isError || content?.data !== undefined) {
                const schema = readResults[name as keyof typeof readResults] ??
                  flowResults[name as keyof typeof flowResults] ??
                  commandResults[name as keyof typeof commandResults] ?? commandResults.receipt;
                // In-memory transport retains undefined properties omitted on the JSON wire.
                const wire = JSON.parse(JSON.stringify(content?.data ?? null));
                expect(schema.safeParse(wire).success, name).toBe(true);
              }
              return result;
            },
          };
          await domains(url,contract.token,password,1,async()=>{},undefined,false,group,checked,sdkTools);
        } finally {
          await local.close();
        }
      },
    );
});
