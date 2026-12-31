import { openSync, fstatSync, readFileSync, constants, closeSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { callOwned, liveWriters, openReader } from './mcp.mjs';
import { spawnSync } from 'node:child_process';
import { noteCycle, taskCycle } from '../test/note-cycle.mjs';
import { examples } from '../test/examples.ts';
import { domains } from '../test/domains.mjs';
import { verifyCloudBrowser } from './cloud-browser.mjs';

if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
  console.error('LIVE_TLS_REQUIRED');
  process.exit(1);
}
let client;
let stage = 'CONFIG';
const readErrors = new Set([
  'AUTH',
  'DECRYPT',
  'NETWORK',
  'HTTP',
  'UNSUPPORTED',
  'CLOCK',
  'CASCADE_CONFLICT',
  'SNAPSHOT',
  'REFERENCE',
  'SCHEMA',
  'GAP',
  'DELTA',
  'CONTRACT',
  'E2EE',
  'RANGE',
  'HIERARCHY',
  'ARCHIVE',
  'CONFLICT',
  'REDUCER',
  'ORDER',
  'NO_BASE',
]);
function checkRead(result) {
  if (!result.isError) return;
  const code = result.structuredContent?.error?.code;
  if (readErrors.has(code)) stage += '_' + code;
  throw Error();
}
async function readLive(name, args = {}) {
  const request = { name, arguments: args };
  let r = await client.callTool(request);
  if (r.structuredContent?.error?.code === 'NETWORK') r = await client.callTool(request);
  checkRead(r);
  return r.structuredContent;
}

// Recover only the eight-event recurrence prefix and its exact, possibly partial, cleanup.
async function recurrenceRegistry(url, token, markerId, seq, writerId) {
  const [, , , start, title, source, rule, copy] = process.argv;
  const first = Number(start);
  if (!Number.isSafeInteger(first) || first<2 || seq<first+7 || seq>first+13 ||
      !/^SP-LAB-[\da-f-]{36}$/.test(title) || ![source,rule].every(id=>/^[\da-f-]{36}$/.test(id)) ||
      !copy?.startsWith(`rpt_${rule}_`) || new Set([source,rule,copy,markerId]).size!==4) throw Error();
  const r=await fetch(`${url}/api/sync/ops?sinceSeq=${first-1}&limit=15`,{
    headers:{Authorization:`Bearer ${token}`},redirect:'error',signal:AbortSignal.timeout(15000),
  });
  if (!r.ok) throw Error();
  const log=await r.json();
  const add='[Task Shared] addTask', edit='[TaskRepeatCfg] Update TaskRepeatCfg';
  const unschedule='[Task Shared] unscheduleTask', remove='[Task Shared] deleteTask';
  const expected=[
    [source,add],[source,'[Task Shared] planTasksForToday'],
    [rule,'[TaskRepeatCfg][Task] Add TaskRepeatCfg to Task'],[rule,edit],[rule,edit],[rule,edit],
    [copy,add],[rule,edit],[rule,edit],[rule,'[Task Shared] deleteTaskRepeatCfg'],
    [copy,unschedule],[copy,remove],[source,unschedule],[source,remove],
  ];
  if (log.gapDetected || log.hasMore || log.latestSeq!==seq || log.ops.length!==seq-first+1 ||
      !log.ops.every(({op,serverSeq},i)=>op.isPayloadEncrypted && serverSeq===first+i &&
        op.clientId===writerId && op.entityId===expected[i][0] &&
        op.actionType===expected[i][1])) throw Error();
  const done=log.ops.length-8;
  const owned=new Set([source,copy]);
  if (done>=4) owned.delete(copy);
  if (done>=6) owned.delete(source);
  for (const id of owned) {
    const {seq:position,data:t}=await readLive('get_task',{id});
    if (position!==seq || t.id!==id || t.title!==title || t.isDone || t.notes || t.parentId ||
        t.projectId!=='INBOX_PROJECT' || t.tagIds.length || t.subTaskIds.length || t.timeSpent ||
        t.repeatCfgId!==(done<2?rule:undefined) || t.dueWithTime || t.deadlineDay || t.deadlineWithTime)
      throw Error();
  }
  if (done<2) {
    const {seq:position,data:cfg}=await readLive('get_recurrence',{id:rule});
    if (position!==seq || cfg.title!==title || cfg.repeatEvery!==3 || cfg.isPaused!==(done===1) ||
        cfg.projectId!=='INBOX_PROJECT' || copy!==`rpt_${rule}_${cfg.lastTaskCreationDay}`) throw Error();
  }
  const tail=[
    ['pause_recurrence',{id:rule}],['delete_recurrence',{id:rule,title}],
    ['unschedule_task',{id:copy}],['delete_task',{id:copy,title}],
    ['unschedule_task',{id:source}],['delete_task',{id:source,title}],
  ].slice(done);
  return {owned,tail,rule,hasRule:done<2};
}
try {
  stage = 'GIT';
  const git = (...args) => spawnSync('git', args, { stdio: 'ignore' }).status;
  if (process.env.GIT_DIR || process.env.GIT_WORK_TREE || process.env.GIT_INDEX_FILE ||
      git('check-ignore', '-q', '.env.live') !== 0 ||
      git('ls-files', '--error-unmatch', '.env.live') !== 1) throw Error();
  stage = 'CONFIG';
  const fd = openSync(
    '.env.live',
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  const stat = fstatSync(fd);
  if (
    !stat.isFile() ||
    stat.nlink !== 1 ||
    stat.uid !== process.getuid() ||
    (stat.mode & 0o7777) !== 0o600 ||
    stat.size > 16384
  )
    throw Error();
  const env = parseEnv(readFileSync(fd, 'utf8'));
  closeSync(fd);
  const {
    SP_TEST_SYNC_URL: url,
    SP_TEST_SYNC_TOKEN: token,
    SP_TEST_ENCRYPTION_PASSWORD: password,
    SP_TEST_MARKER: marker,
  } = env;
  if (
    env.SP_LIVE_TESTS_ENABLED !== 'true' ||
    !['true', 'false'].includes(env.SP_LIVE_WRITE_TESTS_ENABLED) ||
    url !== 'https://sync.super-productivity.com' ||
    !password ||
    !token ||
    token.startsWith('sp_cap_') ||
    !/^SP-TEST-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(marker)
  )
    throw Error();
  let markerId;
  for (let i = 0; i < 2; i++) {
    stage = 'CONNECT';
    client = await openReader(url, token, password);
    const started = performance.now();
    stage = `MARKER_REQUEST_${i + 1}`;
    const res = await client.callTool({
      name: 'search_tasks',
      arguments: { query: marker, limit: 2 },
    });
    const data = res.structuredContent?.data;
    checkRead(res);
    stage = `MARKER_${data?.total === 0 ? 'MISSING' : data?.total > 1 ? 'AMBIGUOUS' : 'MISMATCH'}_${i + 1}`;
    if (data?.total !== 1 || data.items[0].title !== marker) throw Error();
    stage = `MARKER_ID_${i + 1}`;
    if (!data.items[0].id || (i && markerId !== data.items[0].id)) throw Error();
    markerId = data.items[0].id;
    console.error('MARKER_CHECK_MS', i + 1, Math.round(performance.now() - started));
    stage = `VALIDATE_${i + 1}`;
    const check = await client.callTool({ name: 'validate_state', arguments: {} });
    checkRead(check);
    if (!check.structuredContent?.data?.valid) throw Error();
    if (i === 0) await client.close();
  }
  console.error('LIVE_READ_MARKER_OK');
  if (process.argv[2] === '--audit-cleanup') {
    stage='CLEANUP_BASELINE';
    const {seq}=await readLive('sync_pull',{rebuild:true});
    const tasks=await readLive('list_tasks',{limit:25});
    if (tasks.seq!==seq || tasks.data.total!==2 || tasks.data.items.length!==2 ||
        !tasks.data.items.some(t=>t.id===markerId)) throw Error();
    const controls=new Set();
    for (const {id} of tasks.data.items) {
      const {seq:position,data:t}=await readLive('get_task',{id});
      if (position!==seq || t.id!==id || t.isDone || t.parentId || t.projectId!=='INBOX_PROJECT' ||
          t.title!==(id===markerId?marker:'Optional: getting started tips')) throw Error();
      controls.add(id);
    }
    if (controls.size!==2) throw Error();
    for (const name of ['list_notes','list_archived_tasks','list_recurring_tasks','list_sections','list_projects','list_tags']) {
      const r=await readLive(name);
      if (r.seq!==seq || r.data.total!==Number(['list_projects','list_tags'].includes(name))) throw Error();
    }
    stage='CLEANUP_JOURNAL';
    // Last independently audited checkpoint of this dedicated alpha.3 account.
    let since=1396;
    if (seq<=since) throw Error();
    while (since<seq) {
      const response=await fetch(`${url}/api/sync/ops?sinceSeq=${since}&limit=100`,{
        headers:{Authorization:`Bearer ${token}`},redirect:'error',signal:AbortSignal.timeout(15000),
      });
      if (!response.ok) throw Error();
      const log=await response.json();
      if (log.gapDetected || log.latestSeq!==seq || !log.ops.length) throw Error();
      for (const {op,serverSeq} of log.ops) {
        if (serverSeq!==++since || !op.isPayloadEncrypted || ['GLOBAL_CONFIG','ALL'].includes(op.entityType) ||
            [op.entityId,...(op.entityIds??[])].some(id=>controls.has(id))) throw Error();
      }
      if (since>seq || log.hasMore!==(since<seq)) throw Error();
    }
    if ((await readLive('sync_status')).seq!==seq) throw Error();
    console.error('CONTROL_AND_SETTINGS_JOURNAL_OK',seq);
  }
  if (process.argv[2] === '--inspect-domains') {
    stage='INSPECT';
    const r=await client.callTool({name:'list_recurring_tasks',arguments:{}});
    checkRead(r);
    const {seq,data}=r.structuredContent;
    const cfg=data.items[0];
    if (data.total!==1 || !/^SP-LAB-[\da-f-]{36}$/.test(cfg.title)) throw Error();
    const tasks=await client.callTool({name:'list_tasks',arguments:{}});
    checkRead(tasks);
    if (tasks.structuredContent.seq!==seq) throw Error();
    console.error('INTERRUPTED_DOMAIN',seq,tasks.structuredContent.data.items
      .filter(t=>t.title===cfg.title && t.repeatCfgId===cfg.id && t.id!==markerId).length);
  }
  if (process.argv[2] === '--queries') {
    const tools = await client.listTools();
    if (tools.tools.length !== Object.keys(examples).length) throw Error();
    const ids = { t: markerId };
    const missing = [];
    let seq;
    for (const [name, example] of Object.entries(examples)) {
      stage = 'QUERY_' + name;
      const args = { ...example };
      if (name === 'list_tasks') delete args.tagId;
      if (name === 'search_tasks') args.query = marker;
      if (args.id) args.id = ids[args.id] ?? args.id;
      const r = await client.callTool({ name, arguments: args });
      if (r.isError) {
        if (
          ['get_note', 'get_recurrence', 'get_archived_task'].includes(name) &&
          r.structuredContent?.error?.code === 'NOT_FOUND'
        ) {
          missing.push(name);
          continue;
        }
        if (
          name === 'get_tag_stats' &&
          args.id === 'TODAY' &&
          r.structuredContent?.error?.code === 'INVALID_PARAMS'
        ) {
          missing.push(name);
          continue;
        }
        throw Error();
      }
      const result = r.structuredContent;
      seq ??= result.seq;
      if (!result.data || result.seq !== seq) throw Error();
      if (name === 'list_tags')
        ids.g = (result.data.items.find((t) => t.id !== 'TODAY') ?? result.data.items[0])?.id;
      if (name === 'list_habits') ids.h = result.data.items[0]?.id;
      if (name === 'get_task' && result.data.title !== marker) throw Error();
      if (name === 'get_server_status' && (result.data.latestSeq !== seq || result.data.storageUsedBytes <= 0))
        throw Error();
      if (name === 'list_restore_points' && !result.data.restorePoints.length) throw Error();
    }
    console.error(
      'LIVE_QUERY_RESULTS',
      tools.tools.length - missing.length,
      'NEGATIVE_ONLY',
      missing.join(','),
    );
  }
  if (['--counts', '--task'].includes(process.argv[2])) {
    stage = 'COUNTS';
    const counts = { open: 0, completed: 0, subtasks: 0, inbox: 0 };
    let seq,
      other,
      found = false;
    for (let offset = 0; ; offset += 50) {
      const r = await client.callTool({ name: 'list_tasks', arguments: { offset, limit: 50 } });
      if (r.isError || (seq !== undefined && seq !== r.structuredContent.seq)) throw Error();
      seq = r.structuredContent.seq;
      const { items, total } = r.structuredContent.data;
      for (const t of items) {
        if (t.id === markerId) {
          found = true;
          continue;
        }
        other = t;
        counts[t.isDone ? 'completed' : 'open']++;
        if (t.parentId) counts.subtasks++;
        if (t.projectId === 'INBOX_PROJECT') counts.inbox++;
      }
      if (offset + items.length === total) break;
      if (items.length !== 50) throw Error();
    }
    if (!found) throw Error();
    console.error('EXCLUDING_MARKER', counts);
    if (other && counts.open + counts.completed === 1) {
      console.error('TASK_METADATA', {
        tags: other.tagIds?.length ?? 0,
        scheduled: Boolean(other.dueDay || other.dueWithTime),
        deadline: Boolean(other.deadlineDay || other.deadlineWithTime),
        recurring: Boolean(other.repeatCfgId),
        estimateMs: other.timeEstimate,
        spentMs: other.timeSpent,
      });
      if (process.argv[2] === '--task' && process.stdout.isTTY)
        process.stdout.write(`Название: ${other.title.replace(/[\p{Cc}\p{Cf}]/gu, '')}\n`);
    }
  }
  const tasksOnly = process.argv[2] === '--write-tasks';
  const recovery = process.argv[2] === '--recover-domains';
  const webRoundtrip = process.argv[2] === '--web-roundtrip';
  const domainRun = [
    '--domains',
    '--collections',
    '--habits',
    '--flows',
    '--editing',
    '--timer',
    '--planner',
    '--menus',
    '--workspace',
    '--archive-tree',
    '--calendar',
    '--calendar-edges',
    '--calendar-yearly',
    '--mcp-completion',
    '--metrics',
    '--extras',
    '--folders',
    '--backlog',
  ].includes(process.argv[2]);
  if (process.argv[2] === '--web') {
    stage = 'WEB';
    const status = await client.callTool({ name:'sync_status', arguments:{} });
    checkRead(status);
    await verifyCloudBrowser({ root: process.argv[3], url, token, password, marker, markerId,
      observe: compare => compare(status.structuredContent.seq, 'baseline') });
    console.error('CLOUD_WEB_MARKER_OK');
  }
  if (process.argv[2] === '--write' || tasksOnly || domainRun || webRoundtrip || recovery) {
    stage = 'WRITE_FLAG';
    if (env.SP_LIVE_WRITE_TESTS_ENABLED !== 'true') throw Error();
    stage = 'WRITER_IDS';
    const live = liveWriters(env);
    stage = 'ISOLATION';
    const read = readLive;
    const base = await read('sync_status');
    const registry = recovery ? await recurrenceRegistry(url,token,markerId,base.seq,live.writer) : undefined;
    const protectedCount=base.data.tasks-(registry?.owned.size??0);
    stage = 'TASK_COUNT';
    if (![1, 2].includes(protectedCount)) throw Error();
    stage = 'PROJECT_COUNT';
    if (base.data.projects !== 1) throw Error();
    stage = 'PROTECTED_TASKS';
    const protectedTasks = async (seq, ownedId) => {
      const owned = ownedId instanceof Set ? ownedId : new Set(ownedId ? [ownedId] : []);
      const list = await read('list_tasks', { limit: 25 });
      const protectedRows = list.data.items.filter((t) => !owned.has(t.id));
      if (
        list.seq !== seq ||
        list.data.total !== protectedCount + owned.size ||
        protectedRows.length !== protectedCount ||
        !list.data.items.some((t) => t.id === markerId)
      )
        throw Error();
      const tasks = [];
      for (const { id } of protectedRows) {
        const { data: t, seq: current } = await read('get_task', { id });
        if (
          current !== seq ||
          t.id !== id ||
          t.projectId !== 'INBOX_PROJECT' ||
          t.isDone ||
          t.parentId ||
          t.title !== (id === markerId ? marker : 'Optional: getting started tips')
        )
          throw Error();
        tasks.push(t);
      }
      return JSON.stringify(tasks);
    };
    const original = await protectedTasks(base.seq,registry?.owned);
    const settings = await read('get_task_settings');
    if (settings.seq!==base.seq) throw Error();
    stage = 'DEFAULT_COUNTERS';
    const defaults = new Map([
      ['STANDING_DESK_ID', 'Standing Desk Timer'],
      ['COFFEE_COUNTER', 'Coffee Counter'],
      ['STRETCHING_COUNTER', 'Stretching Counter'],
    ]);
    const counters = await read('list_habits');
    if (
      counters.seq !== base.seq ||
      counters.data.total !== counters.data.items.length ||
      counters.data.items.some(
        (c) => !defaults.has(c.id) || defaults.get(c.id) !== c.title || c.isEnabled !== false,
      )
    )
      throw Error();
    const boards = await read('list_boards',{limit:100});
    if (boards.seq !== base.seq || boards.data.total !== boards.data.items.length ||
        boards.data.items.some(b=>b.id.startsWith('mcp-board-'))) throw Error();
    for (const name of ['list_notes', 'list_archived_tasks', 'list_recurring_tasks','list_sections']) {
      stage = 'ISOLATION_' + name;
      const r = await read(name);
      if (r.seq !== base.seq || r.data.total !== Number(name==='list_recurring_tasks' && !!registry?.hasRule)) throw Error();
    }
    stage = 'WRITE';
    let webFailure;
    const observed = run => {
      if (process.argv[3] !== '--web') return run();
      return verifyCloudBrowser({
        root:process.argv[4], url, token, password, marker, markerId,
        observe:async compare => {
          await compare(base.seq, 'baseline');
          return run(async (seq, name, checkMenu) => {
            if (webFailure) return;
            try {
              const verifiedSeq = await compare(seq,name,checkMenu);
              console.error('CLOUD_WEB_MATCH', name, verifiedSeq);
            } catch (error) {
              // Keep the ownership checks and the normal cleanup path active.
              webFailure = error;
              console.error('CLOUD_WEB_MISMATCH', name, seq,
                /^SP_WEB_[a-z-]+$/.test(error.message) ? error.message : 'unverified');
            }
          });
        },
      });
    };
    let finalSeq = base.seq + (tasksOnly ? 8 : 3);
    if (registry) {
      const tags=await read('list_tags');
      if (tags.seq!==base.seq || tags.data.total!==1 || tags.data.items[0]?.id!=='TODAY') throw Error();
      const writer=await openReader(url,token,password,undefined,live.writer,true,true);
      finalSeq=base.seq;
      try {
        const status=await writer.callTool({name:'sync_status'});
        if (status.isError || status.structuredContent.seq!==finalSeq || status.structuredContent.data.pending.length)
          throw Error();
        for (const [name,args] of registry.tail) {
          stage='RECONCILE_'+name;
          if ((await protectedTasks(finalSeq,registry.owned))!==original) throw Error();
          const r=await callOwned(writer,{name,arguments:{...args,expectedSeq:finalSeq}},
            new Set([...registry.owned, registry.rule]));
          if (r.isError || r.structuredContent.seq!==++finalSeq || r.structuredContent.data.id!==args.id ||
              r.structuredContent.data.status!=='confirmed') throw Error();
          if (name==='delete_task') registry.owned.delete(args.id);
          console.error('LIVE_RECONCILED',name,finalSeq);
        }
      } finally { await writer.close(); }
    } else if (webRoundtrip) {
      stage = 'WEB_BASELINE';
      const root = process.argv[3];
      await verifyCloudBrowser({ root, url, token, password, marker, markerId });
      const writer = await openReader(url, token, password, undefined, live.writer, true, true);
      const title = 'SP-LAB-' + crypto.randomUUID();
      try {
        stage = 'WEB_CREATE';
        const created = await writer.callTool({
          name: 'create_task',
          arguments: { title, expectedSeq: base.seq, projectId: 'INBOX_PROJECT' },
        });
        const id = created.structuredContent?.data?.id;
        if (
          !id ||
          created.isError ||
          created.structuredContent.seq !== base.seq + 1 ||
          id === markerId
        )
          throw Error();
        const target = { title, id, seq: base.seq + 1 };
        if ((await protectedTasks(target.seq, id)) !== original) throw Error();
        stage = 'WEB_VERIFY';
        const failure = await verifyCloudBrowser({ root, url, token, password, marker, markerId, target })
          .then(()=>null, error=>error);
        {
          const item = await read('get_task', { id });
          const renamed = item.data.title === title + '-renamed';
          const timed = item.data.timeSpent===60000;
          if (
            (!renamed && item.data.title !== title) ||
            (!timed && item.data.timeSpent!==0) || (timed && !renamed) ||
            item.seq !== target.seq + Number(renamed) + Number(timed) ||
            item.data.projectId !== 'INBOX_PROJECT' ||
            item.data.id !== id ||
            item.data.subTaskIds?.length ||
            (await protectedTasks(item.seq, id)) !== original
          )
            throw Error();
          const removed = await callOwned(writer, {
            name: 'delete_task',
            arguments: { id, title: item.data.title, expectedSeq: item.seq },
          }, new Set([id]));
          finalSeq = item.seq + 1;
          if (removed.isError || removed.structuredContent.seq !== finalSeq) throw Error();
          if (failure) throw failure;
          if (!renamed || !timed) throw Error();
        }
      } finally {
        await writer.close();
      }
    } else if (domainRun) {
      const tags = await read('list_tags');
      if (tags.seq !== base.seq || tags.data.total !== 1 || tags.data.items[0]?.id !== 'TODAY')
        throw Error();
      const active = new Set();
      const menus=async()=>Promise.all(['TAG','PROJECT'].map(async menuType=>{
        const menu=await read('list_menu',{menuType,limit:100});
        if (menu.data.total!==menu.data.items.length) throw Error();
        return menu.data;
      }));
      const before=process.argv[2]==='--folders' ? await menus() : undefined;
      let metricDay;
      finalSeq = await observed(compare => domains(
        url,
        token,
        password,
        base.seq,
        async (seq, name, id, owned, checkMenu) => {
          stage = 'VERIFY_' + name;
          await compare?.(seq, name, checkMenu);
          if (name==='create_metric') metricDay=id;
          if (name==='delete_metric') {
            if (!metricDay || metricDay!==id) throw Error();
            const cold=await read('sync_pull',{rebuild:true});
            const result=await read('get_metric',{date:id});
            if (cold.seq!==seq || result.seq!==seq || result.data.metric!==null) throw Error();
          }
          if (
            [
              'create_task',
              'create_subtask',
              'generate_occurrence',
              'restore_task',
              'duplicate_task',
              'sync_push',
              'sync_now',
            ].includes(name)
          )
            active.add(id);
          else if (name === 'delete_task' || name === 'archive_task') active.delete(id);
          else if (name === 'archive_task_tree' || name === 'restore_task_tree' || name === 'generate_tree') {
            if (id.some(k=>!owned.has(k))) throw Error();
            for (const k of id) {
              if (name==='archive_task_tree') active.delete(k);
              else active.add(k);
            }
          } else if (name === 'delete_task_tree') {
            for (const k of active) if (!owned.has(k)) active.delete(k);
          } else if (name.startsWith('batch_')) {
            active.clear();
            for (const k of owned) active.add(k);
          } else return;
          if (
            [...active].some((k) => !owned.has(k)) ||
            (await protectedTasks(seq, active)) !== original
          )
            throw Error();
          console.error('LIVE_OK', name);
          stage = 'AFTER_' + name;
        },
        undefined,
        live,
        process.argv[2].slice(2),
      ));
      if (before) {
        const cold=await read('sync_pull',{rebuild:true});
        if (cold.seq!==finalSeq || JSON.stringify(await menus())!==JSON.stringify(before)) throw Error();
      }
    } else if (tasksOnly)
      await observed(compare => taskCycle(
        url,
        token,
        password,
        base.seq,
        async (seq, name, id, run) => {
          stage = 'VERIFY_' + name;
          await compare?.(seq, name);
          const deleted = name === 'delete_task';
          if ((await protectedTasks(seq, deleted ? undefined : id)) !== original) throw Error();
          if (!deleted) {
            const r = await read('get_task', { id });
            const t = r.data;
            if (
              r.seq !== seq ||
              t.title !== run + (name === 'create_task' ? 'Synthetic' : 'Edited') ||
              Boolean(t.isDone) !== (name === 'complete_task') ||
              Boolean(t.dueWithTime) !== (name === 'schedule_task') ||
              t.timeSpent !== (name === 'add_time_spent' ? 60000 : 0)
            )
              throw Error();
          }
          console.error('LIVE_OK', name);
          stage = 'WRITE_AFTER_' + name;
        },
        undefined,
        live,
      ));
    else
      await observed(compare => noteCycle(url, token, password, 'INBOX_PROJECT', base.seq, async (seq, name) => {
        await compare?.(seq, name);
        if ((await protectedTasks(seq)) !== original) throw Error();
      }, undefined, live));
    stage = 'CLEANUP';
    await read('sync_pull', { rebuild: true });
    const remaining = await read('list_notes');
    const preserved=await read('get_task_settings');
    if (preserved.seq!==finalSeq || JSON.stringify(settings.data)!==JSON.stringify(preserved.data)) throw Error();
    const after = await read('list_habits');
    if (after.seq !== remaining.seq || JSON.stringify(after.data) !== JSON.stringify(counters.data))
      throw Error();
    if (
      remaining.data.total !== 0 ||
      remaining.seq !== finalSeq ||
      (await protectedTasks(remaining.seq)) !== original
    )
      throw Error();
    if (domainRun || recovery) {
      const afterBoards = await read('list_boards',{limit:100});
      if (afterBoards.seq !== finalSeq || JSON.stringify(afterBoards.data)!==JSON.stringify(boards.data)) throw Error();
      for (const name of ['list_tags', 'list_archived_tasks', 'list_recurring_tasks','list_sections','list_projects']) {
        const r = await read(name);
        if (r.seq !== finalSeq || r.data.total !== (['list_tags','list_projects'].includes(name) ? 1 : 0)) throw Error();
      }
    }
    if (webFailure) {
      console.error('LIVE_CLEANUP_OK');
      throw webFailure;
    }
    console.error(
      recovery ? 'LIVE_RECOVERY_CLEANUP_OK' : webRoundtrip
        ? 'LIVE_WEB_ROUNDTRIP_OK'
        : domainRun
          ? 'LIVE_DOMAINS_OK'
          : tasksOnly
            ? 'LIVE_TASK_CYCLE_OK'
            : 'LIVE_NOTE_CYCLE_OK',
    );
  }
} catch (e) {
  if (/^SP_WEB_[a-z-]+$/.test(e.message)) console.error(e.message);
  if (/^DOMAIN_[a-z_]+_[A-Z_]+$/.test(e.message)) console.error(e.message);
  console.error('LIVE_FAILED', stage);
  process.exitCode = 1;
} finally {
  await client?.close();
}
