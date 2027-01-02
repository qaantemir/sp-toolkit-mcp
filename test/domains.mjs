import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { callOwned, openReader } from '../scripts/mcp.mjs';
import { extendedExamples } from './examples.ts';
import { sectionCycle } from './sections.mjs';
import { boardCycle } from './boards.mjs';
import { metricCycle } from './metrics.mjs';
import { backlogCycle } from './backlog.mjs';
import { attachmentCycle } from './attachments.mjs';
import { habitCycle } from './habits.mjs';
import { plannerTransferCycle } from './planner-transfer.mjs';

export async function domains(
  url,
  token,
  password,
  seq,
  verify,
  entry,
  live = false,
  group = 'all',
  peer,
  covered,
) {
  if (url !== (live ? 'https://sync.super-productivity.com' : 'http://127.0.0.1:19876'))
    throw Error('ORIGIN');
  const run = `SP-LAB-${randomUUID()}`;
  if (live && peer) throw Error('ORIGIN');
  const writer =
    peer ??
    (await openReader(
      url,
      token,
      password,
      entry,
      live ? live.writer : randomUUID(),
      true,
      true,
    ));
  const owned = new Set();
  const withMenu = live && ['collections','workspace','menus','backlog'].includes(group);
  // An independent SP may initialise its project menu after project creation.
  // Only accept that exact interleaving, after the MCP has replayed and validated it.
  async function checkMenu(after, ownId, operationId) {
    const r = await fetch(`${url}/api/sync/ops?sinceSeq=${seq}&limit=3`, {
      headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw Error('HTTP');
    const log = await r.json();
    const other = log.ops.filter(({ op }) => op.clientId !== live.writer);
    const own = log.ops.filter(({ op }) => op.clientId === live.writer);
    if (log.gapDetected || log.hasMore || log.latestSeq !== after || after !== seq + log.ops.length ||
      log.ops.some(({op,serverSeq},i) => !op.isPayloadEncrypted || serverSeq !== seq+i+1) ||
      other.length !== 1 || other[0].op.actionType !== '[MenuTree] Update Project Tree' ||
      other[0].op.entityType !== 'MENU_TREE' || other[0].op.opType !== 'UPD' || other[0].op.entityId !== 'projectTree' ||
      (ownId ? own.length !== 1 || own[0].op.entityId !== ownId || own[0].op.id!==operationId : own.length !== 0))
      throw Error('STALE');
    const menu = await call('list_menu', {menuType:'PROJECT', limit:100});
    if (menu.seq !== after || !menu.data.total || menu.data.total !== menu.data.items.length ||
        menu.data.items.some(n => n.kind !== 'PROJECT' || n.parentId !== null || !owned.has(n.id)))
      throw Error('STALE');
    console.error('LIVE_MENU_CONFIRMED', other[0].serverSeq);
    seq = after;
  }
  const call = async (name, args = {}) => {
    const r = await callOwned(writer, { name, arguments: args }, owned);
    if (r.isError) {
      const {error,data}=r.structuredContent ?? {};
      const failure=Error('DOMAIN_' + name + '_' + error?.code);
      if (error?.code==='APPLIED_REFRESH' && data?.status==='confirmed' && data.id && data.operationId)
        failure.receipt=data;
      throw failure;
    }
    if (!args.dryRun && (name !== 'sync_now' || args.operationId))
      covered?.add(name);
    return r.structuredContent;
  };
  const read = async (name, args) => {
    const r = await call(name, args).catch(error=>{
      if (!live || !/^(?:get|list)_/.test(name) || error.message!==`DOMAIN_${name}_NETWORK`) throw error;
      return call(name,args);
    });
    if (r.seq === seq + 1 && withMenu) await checkMenu(r.seq);
    if (r.seq !== seq) throw Error('STALE');
    return r.data;
  };
  const list = async (name, args) => {
    const { items, total } = await read(name, { ...args, limit: 100 });
    if (items.length !== total) throw Error('SCOPE_' + name);
    return items;
  };
  const write = async (name, args) => {
    const folder=name==='create_menu_folder';
    if ((folder && owned.has(args.id)) ||
        [folder ? null : args.id, args.folderId, args.tagId, args.parentId, args.afterTaskId, args.taskId, args.targetSectionId,
        ...(args.ids ?? [])].some(k => k && !owned.has(k)) ||
        [args.projectId,args.targetProjectId].some(k => k && k !== 'INBOX_PROJECT' && !owned.has(k)))
      throw Error('OWNER');
    const expectedId = folder || name==='move_menu_item' ? (args.menuType==='TAG'?'tagTree':'projectTree')
      : name === 'reorder_today' ? 'TODAY'
      : name === 'update_work_session' ? `${args.contextType}:${args.id}:${args.date}` : args.id;
    let id;
    const send = () => call(name, { ...args, expectedSeq: seq });
    if (name==='delete_recurrence' || name==='delete_menu_folder') {
      const preview=await read(name,{...args,expectedSeq:seq,dryRun:true});
      if (preview.status!=='preview' || preview.affectedIds[0]!==args.id ||
          preview.affectedIds.some(k=>!owned.has(k))) throw Error('OWNER');
    }
    try {
      const r = await send();
      if (r.seq !== ++seq || r.data.status !== 'confirmed' || !r.data.id) throw Error('ACK');
      id = r.data.id;
    } catch (e) {
      if (!withMenu || !(args.id && owned.has(args.id) || name==='create_task' &&
          (owned.has(args.projectId) || args.projectId==='INBOX_PROJECT'))) throw e;
      const applied = e.receipt;
      if (!applied && e.message !== 'DOMAIN_' + name + '_CONFLICT') throw e;
      const current = await call('sync_status');
      if (current.data.pending.length) throw e;
      await checkMenu(current.seq, applied?.id, applied?.operationId);
      if (!applied) {
        const r = await send();
        if (r.seq !== ++seq || r.data.status !== 'confirmed' || !r.data.id) throw Error('ACK');
        id=r.data.id;
      }
      else id=applied.id;
    }
    if (folder) {
      if (id!==expectedId) throw Error('OWNER');
      id=args.id;
      owned.add(id);
    } else if (name.startsWith('create_')) {
      if (owned.has(id)) throw Error('COLLISION');
      owned.add(id);
    } else if (id !== expectedId) throw Error('OWNER');
    if (name.startsWith('delete_')) owned.delete(id);
    if (live && group === 'collections') console.error('COLLECTION_CONFIRMED', name, seq);
    const observed = await verify(seq, name, id, owned,
      withMenu && name === 'create_project' ? checkMenu : undefined);
    if (observed !== undefined) {
      if (live || name !== 'create_project' || observed !== seq + 1) throw Error('STALE');
      seq = observed;
    }
    return id;
  };
  const task = () => write('create_task', { title: run, projectId: 'INBOX_PROJECT' });
  const remove = async (id) => {
    const t = await read('get_task', { id });
    if (
      t.title !== run ||
      t.projectId !== 'INBOX_PROJECT' ||
      t.tagIds.length ||
      t.repeatCfgId ||
      t.parentId ||
      t.subTaskIds?.length
    )
      throw Error('OWNER');
    await write('delete_task', { id, title: run });
  };
  try {
    const base = await read('sync_status');
    if (live && base.pending.length) throw Error('SCOPE');
    if (!live)
      for (const [name, args] of Object.entries(extendedExamples)) {
        const bad = await writer.callTool({ name, arguments: { ...args, unknown: true } });
        if (bad.structuredContent?.error?.code !== 'INVALID_PARAMS')
          throw Error('VALIDATION_' + name);
      }
    const date = '2026-03-01';
    if (group === 'habits' || group === 'extras' && !live)
      await habitCycle({ run, write, read, date });
    if (group === 'planner' || group === 'extras' && !live)
      await plannerTransferCycle({ run, write, read, task, remove });
    if (group==='backlog' || (group==='menus' && !live)) await backlogCycle({run,write,read});
    if (group === 'metrics' || (group === 'workspace' && !live)) {
      await metricCycle({run,write,read});
    }
    if (group==='extras') {
      const todayNote=await write('create_note',{projectId:null,content:run});
      for (const isLock of [true,false]) {
        await write('update_note',{id:todayNote,isLock});
        const n=await read('get_note',{id:todayNote});
        if (n.isLock!==isLock || n.projectId!==null || !n.isPinnedToToday || n.content!==run ||
          (await read('list_notes',{projectId:null})).items[0]?.id!==todayNote) throw Error('NOTE');
      }
      await write('move_note',{id:todayNote,targetProjectId:'INBOX_PROJECT'});
      const moved=await read('get_note',{id:todayNote});
      if (!moved.isPinnedToToday || moved.projectId!=='INBOX_PROJECT') throw Error('NOTE');
      await write('unpin_note',{id:todayNote});
      await write('delete_note',{id:todayNote});
      if (!live) {
        const settings=await read('get_task_settings');
        const initial=settings.tasks.isMarkdownFormattingInNotesEnabled;
        if (typeof initial!=='boolean') throw Error('LAB_BASE');
        for (const value of [!initial,initial]) {
          const r=await call('update_task_settings',{expectedSeq:seq,isMarkdownFormattingInNotesEnabled:value});
          if (r.seq!==++seq || r.data.id!=='tasks' || r.data.status!=='confirmed' ||
              (await read('get_task_settings')).tasks.isMarkdownFormattingInNotesEnabled!==value) throw Error('LAB_REPLAY');
          await verify(seq,'update_task_settings','tasks',owned);
        }
      }
      await attachmentCycle({run,write,read,task,remove});
      const id=await task();
      const deadlineWithTime=4070908800000, deadlineRemindAt=deadlineWithTime-60000;
      const reminders=async ()=>(await read('list_reminders',{limit:100})).items.filter(x=>x.taskId===id);
      await write('set_deadline',{id,deadlineWithTime,deadlineRemindAt});
      const rows=await reminders();
      if (rows.length!==1 || rows[0].remindAt!==deadlineRemindAt || rows[0].kind!=='deadline') throw Error('DEADLINE');
      await write('clear_deadline_reminder',{id});
      if ((await reminders()).length || (await read('get_task',{id})).deadlineWithTime!==deadlineWithTime)
        throw Error('DEADLINE');
      await write('remove_deadline',{id});
      await remove(id);
    }
    if (group === 'mcp-completion') {
      if (base.pending.length) throw Error('SCOPE');
      const {today}=await read('get_today',{});
      const day=n=>new Date(Date.parse(today)+n*86400000).toISOString().slice(0,10);
      for (const after of [true,false]) {
        const source=await task();
        await write('plan_for_day',{id:source,date:day(4)});
        const id=await write('create_recurrence',{id:source,repeatEvery:2,waitForCompletion:true,repeatFromCompletionDate:after});
        await write('resume_recurrence',{id});
        const result=await call('complete_task',{id:source,expectedSeq:seq});
        if (result.seq!==seq+(after?2:1) || result.data.id!==source || result.data.status!=='confirmed') throw Error('ACK');
        seq=result.seq;
        await verify(seq,'complete_task',source,owned);
        const cfg=await read('get_recurrence',{id});
        if (cfg.startDate!==(after?today:day(4)) || cfg.lastTaskCreationDay!==cfg.startDate ||
            !(await read('get_task',{id:source})).isDone) throw Error('RULE');
        const date=day(after?2:6), copy=`rpt_${id}_${date}`;
        if (owned.has(copy) || (await call('generate_occurrence',{id,date,expectedSeq:seq,dryRun:true})).data.count!==2)
          throw Error('SCOPE');
        const r=await call('generate_occurrence',{id,date,expectedSeq:seq});
        if (r.seq!==seq+2 || !isDeepStrictEqual(r.data.createdTaskIds,[copy])) throw Error('GENERATE');
        seq=r.seq;
        owned.add(copy);
        await verify(seq,'generate_occurrence',copy,owned);
        await write('pause_recurrence',{id});
        await write('delete_recurrence',{id,title:run});
        for (const taskId of [copy,source]) {
          await write('unschedule_task',{id:taskId});
          await remove(taskId);
        }
      }
    }
    if (group === 'after-completion' && !live) {
      const {today} = await read('get_today',{});
      const day = n => new Date(Date.parse(today)+n*86400000).toISOString().slice(0,10);
      const source = await task();
      await write('plan_for_day',{id:source,date:day(4)});
      const id = await write('create_recurrence',{id:source,repeatEvery:2,repeatFromCompletionDate:true});
      await write('resume_recurrence',{id});
      const generate = (date,dryRun=false) => call('generate_occurrence',{id,date,expectedSeq:seq,dryRun});
      const blocked = async date => {
        const r = await generate(date,true).catch(e=>e);
        if (r.message!=='DOMAIN_generate_occurrence_CONFLICT') throw Error('SCOPE');
      };
      await blocked(day(6));
      if (!owned.has(source)) throw Error('OWNER');
      await verify(seq+2,'web_complete',source,owned);
      seq+=2;
      const cfg=await read('get_recurrence',{id});
      if (cfg.startDate!==today || cfg.lastTaskCreationDay!==today || !cfg.waitForCompletion ||
          !cfg.repeatFromCompletionDate || !(await read('get_task',{id:source})).isDone) throw Error('RULE');
      const date=day(2), copy=`rpt_${id}_${date}`;
      const preview=await generate(date,true);
      if (preview.seq!==seq || preview.data.count!==2 || owned.has(copy)) throw Error('SCOPE');
      const created=await generate(date);
      if (created.seq!==seq+2 || created.data.status!=='confirmed' ||
          !isDeepStrictEqual(created.data.createdTaskIds,[copy])) throw Error('GENERATE');
      owned.add(copy);
      seq=created.seq;
      await verify(seq,'generate_occurrence',copy,owned);
      const t=await read('get_task',{id:copy});
      if (t.repeatCfgId!==id || t.isDone || t.dueDay!==date ||
          (await read('get_recurrence',{id})).lastTaskCreationDay!==date) throw Error('OCCURRENCE');
      const again=await generate(date);
      if (again.seq!==seq || again.data.count!==0) throw Error('DUPLICATE');
      await blocked(day(4));
      await write('pause_recurrence',{id});
      await write('delete_recurrence',{id,title:run});
      for (const taskId of [copy,source]) {
        await write('unschedule_task',{id:taskId});
        await remove(taskId);
      }
    }
    if (group === 'calendar-edges' || group === 'calendar-yearly') {
      for (const [repeatCycle,start,...dates] of [
        ['MONTHLY','2031-01-31','2031-02-28','2031-03-31'],
        ['MONTHLY','2032-01-31','2032-02-29','2032-03-31'],
        ['YEARLY','2032-02-29','2033-02-28','2034-02-28','2035-02-28','2036-02-29'],
      ]) {
        if (group === 'calendar-yearly' && repeatCycle !== 'YEARLY') continue;
        // Space cloud bursts without restarting the client or retrying any write.
        if (live && group === 'calendar-edges' && start !== '2031-01-31') await delay(60000);
        const source = await task();
        await write('plan_for_day',{id:source,date:start});
        const id = await write('create_recurrence',{id:source,repeatCycle,repeatEvery:1});
        await write('resume_recurrence',{id});
        const copies = [source];
        for (const date of dates) {
          const copy = `rpt_${id}_${date}`;
          const generate = () => call('generate_occurrence',{id,date,expectedSeq:seq});
          if (owned.has(copy)) throw Error('COLLISION');
          const preview=await call('generate_occurrence',{id,date,expectedSeq:seq,dryRun:true});
          if (preview.seq!==seq || !isDeepStrictEqual(preview.data.createdTaskIds,[copy])) throw Error('SCOPE');
          const result = await generate();
          if (result.seq!==seq+2 || result.data.status!=='confirmed' ||
              !isDeepStrictEqual(result.data.createdTaskIds,[copy]) ||
              new Set(result.data.operationIds).size!==2) throw Error('GENERATE');
          seq=result.seq;
          owned.add(copy);
          copies.push(copy);
          await verify(seq,'generate_occurrence',copy,owned);
          const cfg = await read('get_recurrence',{id});
          const t = await read('get_task',{id:copy});
          if (cfg.startDate!==start || cfg.lastTaskCreationDay!==date || cfg.repeatCycle!==repeatCycle ||
              t.repeatCfgId!==id || t.dueDay!==date || t.title!==run) throw Error('OCCURRENCE');
          const again = await generate();
          if (again.seq!==seq || again.data.count!==0) throw Error('DUPLICATE');
        }
        await write('pause_recurrence',{id});
        await write('delete_recurrence',{id,title:run});
        for (const taskId of copies) {
          await write('unschedule_task',{id:taskId});
          await remove(taskId);
        }
      }
    }
    if (group === 'calendar') {
      const source = await task();
      await write('plan_for_today',{id:source});
      const section = await write('create_section',{projectId:'INBOX_PROJECT',title:run});
      await write('add_task_to_section',{id:section,taskId:source,afterTaskId:null});
      const start = (await read('get_task',{id:source})).dueDay;
      const day = n => new Date(Date.parse(start)+n*86400000).toISOString().slice(0,10);
      const due = day(7);
      const subTaskTemplates = [30000,60000].map(timeEstimate=>({title:run,notes:run,timeEstimate}));
      const id = await write('create_recurrence',{id:source,repeatCycle:'WEEKLY',repeatEvery:1,
        startTime:'14:30',remindAt:'m15',repeatUntilDay:due,deadlineOffsetDays:2,subTaskTemplates});
      await write('resume_recurrence',{id});
      const generate = dryRun => call('generate_occurrence',{id,date:due,dryRun,expectedSeq:seq});
      const preview = await generate(true);
      const copy = `rpt_${id}_${due}`;
      const children = subTaskTemplates.map(({title},i)=>({id:`${copy}_sub_${i}`,title}));
      const ids = [copy,...children.map(c=>c.id)];
      if (preview.seq!==seq || preview.data.status!=='preview' || preview.data.count!==6 ||
          preview.data.createdTaskIds.join()!==ids.join() || ids.some(k=>owned.has(k))) throw Error('SCOPE');
      const created = await generate(false);
      if (created.seq!==seq+6 || created.data.status!=='confirmed' || created.data.id!==copy ||
          created.data.createdTaskIds.join()!==ids.join() || new Set(created.data.operationIds).size!==6)
        throw Error('GENERATE');
      seq=created.seq;
      for (const k of created.data.createdTaskIds) owned.add(k);
      await verify(seq,'generate_tree',ids,owned);
      const t=await read('get_task',{id:copy});
      const cfg=await read('get_recurrence',{id});
      const sections=await read('list_sections',{projectId:'INBOX_PROJECT'});
      if (t.repeatCfgId!==id || t.title!==run || t.timeEstimate!==90000 || t.dueDay ||
          t.dueWithTime!==new Date(`${due}T14:30:00`).getTime() || t.remindAt!==t.dueWithTime-900000 ||
          t.deadlineDay!==day(9) || cfg.lastTaskCreationDay!==due || cfg.repeatUntilDay!==due ||
          t.subTaskIds.join()!==ids.slice(1).join() ||
          sections.items.find(x=>x.id===section)?.taskIds.join()!==[copy,source].join()) throw Error('OCCURRENCE');
      for (const [i,c] of children.entries()) {
        const row=await read('get_task',{id:c.id});
        if (row.title!==run || row.notes!==run || row.parentId!==copy || row.timeEstimate!==subTaskTemplates[i].timeEstimate)
          throw Error('TREE');
      }
      const again=await generate(false);
      if (again.seq!==seq || again.data.count || again.data.createdTaskIds.length) throw Error('DUPLICATE');
      await write('pause_recurrence',{id});
      await write('delete_recurrence',{id,title:run});
      for (const taskId of [copy,source]) await write('remove_task_from_section',{id:section,taskId,afterTaskId:null});
      await write('delete_section',{id:section,title:run});
      await write('unschedule_task',{id:copy});
      await write('remove_deadline',{id:copy});
      for (const c of children) await write('update_task',{id:c.id,notes:''});
      const scope=await read('delete_task',{id:copy,title:run,dryRun:true,expectedSeq:seq});
      if (scope.affectedIds.join()!==ids.join() || ids.some(k=>!owned.has(k))) throw Error('SCOPE');
      const deleted=await call('delete_task',{id:copy,title:run,children,expectedSeq:seq});
      if (deleted.seq!==++seq || deleted.data.status!=='confirmed' || deleted.data.id!==copy) throw Error('ACK');
      for (const k of ids) owned.delete(k);
      await verify(seq,'delete_task_tree',copy,owned);
      await write('remove_from_today',{id:source});
      await remove(source);
    }
    if (group === 'archive-tracking' && !live) {
      // Only a freshly seeded disposable loopback account owns these two built-in contexts.
      if (seq!==1) throw Error('LAB_BASE');
      const sessionDays = [{id:'INBOX_PROJECT',contextType:'PROJECT',date},{id:'TODAY',contextType:'TAG',date}];
      const startAt=Date.parse(date+'T09:00:00Z');
      const fields={startAt,endAt:startAt+3600000,breakCount:1,breakMs:60000};
      const sessions = async ({id, contextType}) =>
        read('get_work_sessions',{id,contextType,from:date,to:date});
      for (const ctx of sessionDays) {
        if ((await sessions(ctx)).total) throw Error('OCCUPIED');
        const r=await call('update_work_session',{...ctx,...fields,expectedSeq:seq});
        if (r.seq!==++seq || r.data.status!=='confirmed' || r.data.id!==`${ctx.contextType}:${ctx.id}:${date}`)
          throw Error('ACK');
        await verify(seq,'update_work_session',r.data.id,owned);
      }
      const check = async tier => {
        for (const ctx of sessionDays)
          if (!isDeepStrictEqual((await sessions(ctx)).items,[{tier,date,...fields}])) throw Error('SESSION');
      };
      await check('active');
      const id=await task();
      await write('complete_task',{id});
      const preview=await read('archive_task',{id,expectedSeq:seq,dryRun:true});
      if (!isDeepStrictEqual(preview.sessionDays,sessionDays) || !isDeepStrictEqual(preview.affectedIds,[id]))
        throw Error('SCOPE');
      const restricted=await openReader(url,token,password,entry,randomUUID());
      try {
        const denied=await restricted.callTool({name:'archive_task',arguments:{id,expectedSeq:seq,sessionDays}});
        if (denied.structuredContent?.error?.code!=='FORBIDDEN') throw Error('SCOPE');
      } finally { await restricted.close(); }
      await write('archive_task',{id,sessionDays});
      await check('young');
      await write('restore_task',{id});
      await read('sync_pull',{rebuild:true});
      await check('young');
      await remove(id);
    }
    if (group==='archive-compress-tree' && !live) {
      if (seq!==1 || (await read('list_archived_tasks',{})).total) throw Error('SCOPE');
      const root=await task(), ids=[root];
      for (const duration of [60000,120000]) {
        const id=await write('create_subtask',{parentId:root,title:run});
        ids.push(id);
        await write('add_time_spent',{id,date,duration});
        await write('complete_task',{id});
      }
      await write('complete_task',{id:root});
      const preview=await read('archive_task',{id:root,expectedSeq:seq,dryRun:true});
      if (!ids.every(id=>owned.has(id)) || !isDeepStrictEqual(preview.affectedIds,ids) ||
          preview.timeSpent!==180000 || preview.sessionDays.length) throw Error('SCOPE');
      const result=await call('archive_task',{id:root,expectedSeq:seq});
      if (result.seq!==++seq || result.data.status!=='confirmed') throw Error('ACK');
      await verify(seq,'archive_task_tree',ids,owned);
      const totals=async()=> (await read('get_worklog',{from:date,to:date})).items
        .filter(row=>ids.includes(row.taskId)).reduce((sum,row)=>sum+row.ms,0);
      if (await totals()!==180000) throw Error('STATS');
      await verify(++seq,'archive_task_compressed',ids,owned);
      await read('sync_pull',{rebuild:true});
      const parent=await read('get_archived_task',{id:root});
      if (parent.subTaskIds.length || parent.timeSpent!==180000 || await totals()!==180000 ||
          (await read('list_archived_tasks',{})).total!==1) throw Error('TREE');
      // This disposable loopback account intentionally retains the compressed fixture for cold replay.
      return seq;
    }
    if (group === 'archive-tree' || group === 'workspace' && !live) {
      const root=await task();
      const tagId=await write('create_tag',{title:run});
      const children=[];
      for (const duration of [60000,120000]) {
        const id=await write('create_subtask',{parentId:root,title:run});
        children.push({id,title:run});
        await write('update_task',{id,notes:run,timeEstimate:duration,priority:2});
        await write('add_time_spent',{id,date,duration});
        await write('add_tag_to_task',{id,tagId});
        await write('complete_task',{id});
      }
      await write('complete_task',{id:root});
      const ids=[root,...children.map(c=>c.id)];
      const checkTree=async (archived,open)=>{
        for (const [i,id] of ids.entries()) {
          const item=await read(archived?'get_archived_task':'get_task',{id});
          if (!owned.has(id) || item.id!==id || item.title!==run || item.projectId!=='INBOX_PROJECT' ||
              item.isDone!==(i!==0 || !open) || item.timeSpent!==[180000,60000,120000][i] ||
              (i && (item.notes!==run || item.timeEstimate!==item.timeSpent || item.priority!==2)) ||
              item.parentId!==(i?root:undefined) || item.tagIds.join()!==(i?tagId:'') ||
              item.subTaskIds.join()!==(i?'':ids.slice(1).join())) throw Error('TREE');
        }
        const stats=await read('get_tag_stats',{id:tagId,from:date,to:date});
        if (stats.ms!==180000) throw Error('STATS');
      };
      await checkTree(false,false);
      if (!live && group === 'archive-tree') {
        const batch = async (name,args,count) => {
          args = {...args,batchId:randomUUID()};
          const preview = await read(name,{...args,expectedSeq:seq,dryRun:true});
          if (preview.count!==count || preview.status!=='preview') throw Error('PREVIEW');
          const r = await call(name,{...args,expectedSeq:seq});
          seq += count;
          if (r.seq!==seq || r.data.status!=='confirmed' || r.data.results.length!==count) throw Error('ACK');
          await verify(seq,name,undefined,owned);
          return r.data.results.map(t=>t.id);
        };
        const [copy,first,,,second] = await batch('batch_create_tasks',{items:[{
          sourceId:root,projectId:'INBOX_PROJECT',includeSubtasks:true,copyTags:true,
        }]},7);
        for (const id of [copy,first,second]) {
          if (!id || owned.has(id)) throw Error('COLLISION');
          owned.add(id);
        }
        const copied = await read('get_task',{id:copy});
        if (!isDeepStrictEqual(copied.subTaskIds,[first,second]) || copied.timeSpent ||
            copied.timeEstimate!==180000) throw Error('TREE');
        await verify(seq,'copy_tree',[copy,first,second],owned);
        await batch('batch_update_tasks',{items:[{id:first,removeTagId:tagId},{id:second,priority:1,notes:'Changed'}]},2);
        for (const reopen of [false,true,false])
          await batch('batch_complete_tasks',{items:[{id:copy}],includeSubtasks:true,reopen},3);
        const archive = {id:root,additionalIds:[copy],expectedSeq:seq};
        const preview = await read('archive_task',{...archive,dryRun:true});
        const all = [root,copy,...ids.slice(1),first,second];
        if (!isDeepStrictEqual(preview.affectedIds,all) || preview.timeSpent!==180000) throw Error('SCOPE');
        const r = await call('archive_task',archive);
        if (r.seq!==++seq || r.data.status!=='confirmed') throw Error('ACK');
        await verify(seq,'archive_task_tree',all,owned);
        await checkTree(true,false);
        await write('restore_task',{id:root});
        await write('complete_task',{id:root});
        await write('restore_task',{id:copy});
        await write('remove_tag_from_task',{id:second,tagId});
        for (const id of [first,second]) await write('update_task',{id,notes:''});
        await write('delete_task',{id:copy,title:run,children:[first,second].map(id=>({id,title:run}))});
        owned.delete(first);
        owned.delete(second);
      }
      for (const name of ['archive_task','restore_task']) {
        const preview=await read(name,{id:root,expectedSeq:seq,dryRun:true});
        if (preview.status!=='preview' || preview.affectedIds.join()!==ids.join() || preview.timeSpent!==180000)
          throw Error('SCOPE');
        const result=await call(name,{id:root,expectedSeq:seq});
        if (result.seq!==++seq || result.data.status!=='confirmed' || result.data.id!==root) throw Error('ACK');
        await verify(seq,name+'_tree',ids,owned);
        await checkTree(name==='archive_task',name==='restore_task');
      }
      for (const {id} of children) {
        await write('remove_tag_from_task',{id,tagId});
        await write('update_task',{id,notes:''});
      }
      // Restored parents still carry the archived child snapshots, including their tag IDs.
      const preview=await read('delete_task',{id:root,title:run,dryRun:true,expectedSeq:seq});
      if (preview.affectedIds.join()!==ids.join() || ids.some(id=>!owned.has(id))) throw Error('SCOPE');
      const result=await call('delete_task',{id:root,title:run,children,expectedSeq:seq});
      if (result.seq!==++seq || result.data.status!=='confirmed' || result.data.id!==root) throw Error('ACK');
      for (const id of ids) owned.delete(id);
      await verify(seq,'delete_task_tree',root,owned);
      await write('delete_tag',{id:tagId,title:run});
    }
    if (group === 'workspace') {
      const existing = await read('list_boards');
      await boardCycle({run,write,read,reorder:live && existing.total ? undefined : async ids=>{
        const {items,total}=await read('list_boards',{limit:100});
        const current=items.map(b=>b.id);
        const pair=current.slice(-2).reverse();
        if (total!==current.length || pair.length!==2 || !pair.every(k=>owned.has(k)) ||
            !isDeepStrictEqual(ids,[...current.slice(0,-2),...pair])) throw Error('OWNER');
        const r=await call('reorder_boards',{expectedSeq:seq,ids});
        if (r.seq!==++seq || r.data.status!=='confirmed' || r.data.id!==ids[0]) throw Error('ACK');
        await verify(seq,'reorder_boards',ids[0],owned);
        return r.data.id;
      }});
      await sectionCycle({run,write,read,task,remove});
      const id = await write('create_project',{title:run});
      const contextType = 'PROJECT';
      const sessions = () => read('get_work_sessions',{id,contextType,from:date,to:date});
      if ((await sessions()).total) throw Error('OCCUPIED');
      const startAt = Date.parse(date+'T09:00:00Z'), endAt = startAt+3600000;
      await write('update_work_session',{id,contextType,date,startAt,endAt,breakCount:1,breakMs:60000});
      await write('update_work_session',{id,contextType,date,breakMs:120000});
      const {items:[row],total} = await sessions();
      if (total!==1 || row.tier!=='active' || row.startAt!==startAt || row.endAt!==endAt ||
          row.breakCount!==1 || row.breakMs!==120000) throw Error('SESSION');
      await write('delete_project',{id,title:run,sessionDates:[date]});
      const item = await task();
      await write('update_task',{id:item,priority:3});
      const deadlineWithTime=4070908800000,deadlineRemindAt=deadlineWithTime-60000;
      await write('set_deadline',{id:item,deadlineWithTime,deadlineRemindAt});
      const t = await read('get_task',{id:item});
      if (t.priority!==3 || t.deadlineWithTime!==deadlineWithTime || t.deadlineRemindAt!==deadlineRemindAt)
        throw Error('DEADLINE');
      await write('remove_deadline',{id:item});
      await write('update_task',{id:item,priority:null});
      const cleared = await read('get_task',{id:item});
      if (cleared.priority!=null || cleared.deadlineWithTime || cleared.deadlineRemindAt) throw Error('CLEAR');
      await remove(item);
    }
    if (group === 'all' || group === 'core' || group === 'domains') {
      const id = await task();
      const tags = !live && await list('list_tags');
      const tagId = await write('create_tag', { title: run });
      if (!live && (await read('get_tag', { id: tagId })).title !== run) throw Error('CREATE_TAG');
      await write('update_tag', { id: tagId, title: run + ' tag' });
      if (!live && (await read('get_tag', { id: tagId })).title !== run + ' tag') throw Error('UPDATE_TAG');
      await write('add_tag_to_task', { id, tagId });
      if (!(await read('get_task', { id })).tagIds.includes(tagId)) throw Error('ASSIGN');
      if (!live && !isDeepStrictEqual((await list('get_tasks_by_tag', { id: tagId })).map(t => t.id), [id]))
        throw Error('ASSIGN');
      await write('add_time_spent', { id, date, duration: 60000 });
      const stats = await read('get_tag_stats', { id: tagId, from: date, to: date });
      if (stats.ms !== 60000) throw Error('STATS');
      await write('remove_tag_from_task', { id, tagId });
      if (!live && (await read('get_tasks_by_tag', { id: tagId })).total !== 0) throw Error('UNASSIGN');
      await write('delete_tag', { id: tagId, title: run + ' tag' });
      if (!live && !isDeepStrictEqual(await list('list_tags'), tags)) throw Error('DELETE_TAG');
      await write('complete_task', { id });
      await write('archive_task', { id });
      const archived = await read('get_archived_task', { id });
      if (archived.title !== run || archived.timeSpent !== 60000) throw Error('ARCHIVE');
      await write('restore_task', { id });
      if ((await read('get_task', { id })).timeSpent !== 60000) throw Error('RESTORE');
      await remove(id);
      const instance = await task();
      await write('plan_for_today', { id: instance });
      const rules = !live && await list('list_recurring_tasks');
      const rule = await write('create_recurrence', { id: instance, repeatEvery: 2 });
      await write('update_recurrence', { id: rule, repeatEvery: 3 });
      const cfg = await read('get_recurrence', { id: rule });
      if (cfg.repeatEvery !== 3 || cfg.title !== run || !cfg.isPaused) throw Error('RULE');
      await write('resume_recurrence', { id: rule });
      if (!live) {
        const resumed = await read('get_recurrence', { id: rule });
        if (resumed.isPaused !== false || resumed.lastTaskCreationDay !== cfg.startDate) throw Error('RESUME');
      }
      const skip = new Date(Date.parse(cfg.startDate) + 3 * 86400000).toISOString().slice(0, 10);
      await write('skip_occurrence', { id: rule, date: skip });
      if (!(await read('get_recurrence', { id: rule })).deletedInstanceDates?.includes(skip))
        throw Error('SKIP');
      const dueDay = new Date(Date.parse(skip) + 3 * 86400000).toISOString().slice(0, 10);
      const generate = (dryRun = false) => call('generate_occurrence', {id:rule, date:dueDay, dryRun, expectedSeq:seq});
      const preview = await generate(true);
      const copy = preview.data.id;
      if (preview.seq !== seq || preview.data.status !== 'preview' || preview.data.count !== 2 ||
        copy !== `rpt_${rule}_${dueDay}` || owned.has(copy)) throw Error('PREVIEW');
      const created = await generate();
      if (created.seq !== seq + 2 || created.data.id !== copy || created.data.status !== 'confirmed' ||
        new Set(created.data.operationIds).size !== 2) throw Error('GENERATE');
      seq = created.seq;
      owned.add(copy);
      await verify(seq, 'generate_occurrence', copy, owned);
      const t = await read('get_task', {id: copy});
      if (t.repeatCfgId !== rule || t.title !== run || t.dueDay !== dueDay ||
        (await read('get_recurrence',{id:rule})).lastTaskCreationDay !== dueDay)
        throw Error('OCCURRENCE');
      const duplicate = await generate();
      if (duplicate.seq !== seq || duplicate.data.count || duplicate.data.id !== copy)
        throw Error('DUPLICATE');
      await write('pause_recurrence', { id: rule });
      if (!live) {
        const paused = await read('get_recurrence', { id: rule });
        if (paused.isPaused !== true || paused.lastTaskCreationDay !== dueDay) throw Error('PAUSE');
      }
      await write('delete_recurrence', { id: rule, title: run });
      if (!live) {
        if (!isDeepStrictEqual(await list('list_recurring_tasks'), rules)) throw Error('DELETE_RULE');
        for (const id of [instance, copy])
          if ((await read('get_task', { id })).repeatCfgId != null) throw Error('UNLINK_RULE');
      }
      await write('unschedule_task', {id: copy});
      await remove(copy);
      await write('remove_from_today', { id: instance });
      await remove(instance);
    }
    if (group === 'all' || group === 'core' || group === 'collections') {
      const projects = !live && await list('list_projects');
      const project = await write('create_project', { title: run, isEnableBacklog: true });
      await write('update_project', { id: project, title: run + ' edited' });
      const id = await task();
      await write('update_task', { id, notes: run, timeEstimate: 60000 });
      const edited = await read('get_task', {id});
      if (edited.notes !== run || edited.timeEstimate !== 60000) throw Error('STATE');
      await write('update_task', { id, notes: '', timeEstimate: 0 });
      await write('move_task', { id, targetProjectId: project });
      await write('move_to_backlog', { id });
      if (!live && group === 'collections') {
        await write('archive_project', { id: project });
        if (!(await read('get_project', { id: project })).isArchived ||
            (await read('get_project_backlog', { id: project })).items[0]?.id !== id)
          throw Error('ARCHIVE_WITH_BACKLOG');
        await write('unarchive_project', { id: project });
      }
      if ((await read('get_project_backlog', { id: project })).items[0]?.id !== id)
        throw Error('BACKLOG');
      await write('remove_from_backlog', { id });
      if (!live) {
        const main = await list('get_project_tasks', { id: project });
        if (main.length !== 1 || main[0].id !== id || main[0].projectId !== project ||
            (await read('get_project_backlog', { id: project })).total !== 0) throw Error('REMOVE_FROM_BACKLOG');
        if (group === 'collections') {
          await write('complete_task', { id });
          await write('complete_project', { id: project });
          if (!(await read('get_project', { id: project })).isDone) throw Error('COMPLETE_WITH_TASK');
          await write('reopen_project', { id: project });
          if (!(await read('get_task', { id })).isDone) throw Error('REOPEN_CHANGED_TASK');
          await write('reopen_task', { id });
        }
      }
      await write('move_task', { id, targetProjectId: 'INBOX_PROJECT' });
      await write('set_deadline', { id, deadlineDay: '2099-01-01' });
      if ((await read('get_task', {id})).deadlineDay !== '2099-01-01') throw Error('STATE');
      await write('remove_deadline', { id });
      await write('schedule_task', { id, dueWithTime: 4070908800000 });
      await write('reschedule_task', { id, dueWithTime: 4070995200000 });
      const rescheduled = await read('get_task', {id});
      if (rescheduled.dueWithTime !== 4070995200000 || rescheduled.deadlineDay ||
          rescheduled.notes || rescheduled.timeEstimate) throw Error('STATE');
      await write('unschedule_task', { id });
      await remove(id);
      const note = await write('create_note', { projectId: 'INBOX_PROJECT', content: run });
      await write('move_note', { id: note, targetProjectId: project });
      const n = await read('get_note', { id: note });
      if (n.projectId !== project || n.content !== run) throw Error('NOTE');
      await write('delete_note', { id: note });
      for (const name of [
        'archive_project',
        'unarchive_project',
        'complete_project',
        'reopen_project',
      ]) {
        await write(name, { id: project });
        if (!live) {
          const current = await read('get_project', { id: project });
          const done = name === 'complete_project';
          if (current.isDone !== done || current.isArchived !== (done || name === 'archive_project') ||
              current.title !== run + ' edited' || current.main !== 0 || current.backlog !== 0)
            throw Error('STATE_' + name);
        }
      }
      await write('delete_project', { id: project, title: run + ' edited' });
      if (!live && !isDeepStrictEqual(await list('list_projects'), projects)) throw Error('DELETE_PROJECT');
    }
    if (group === 'all' || group === 'core' || group === 'habits') {
      const habit = await write('create_habit', { title: run });
      await write('update_habit', { id: habit, title: run + ' count' });
      await write('set_habit_value', { id: habit, date, value: 2 });
      if (!live && !isDeepStrictEqual(await list('get_habit_history', { id: habit, from: date, to: date }),
        [{ date, value: 2 }])) throw Error('SET_HABIT_VALUE');
      for (const [name, value] of [
        ['increment_habit', 3],
        ['decrement_habit', 2],
      ]) {
        await write(name, { id: habit, date });
        const history = await read('get_habit_history', { id: habit, from: date, to: date });
        if (history.items[0]?.value !== value) throw Error('HABIT');
      }
      await write('delete_habit', { id: habit, title: run + ' count' });
    }
    if (group === 'all' || group === 'extended' || group === 'editing') {
      const parentId = await task();
      const id = await write('create_subtask', { parentId, title: run });
      for (const [mode,expected] of [['hide-all',2],['hide-done',1],['show',undefined]]) {
        await write('set_subtask_visibility',{id:parentId,mode});
        const parent=await read('get_task',{id:parentId});
        if (parent._hideSubTasksMode!==expected || parent.subTaskIds.join()!==id) throw Error('TREE');
      }
      await write('convert_to_main_task', { id });
      await write('convert_to_subtask', { id, parentId });
      if ((await read('get_task', { id })).parentId !== parentId) throw Error('PARENT');
      await write('convert_to_main_task', { id });
      const one = await write('create_subtask', {parentId, title: run});
      const two = await write('create_subtask', {parentId, title: run});
      await write('add_time_spent', {id:two, date, duration:60000});
      await write('move_subtask', {id:two, parentId, afterTaskId:null});
      const siblings = await read('get_task', {id:parentId});
      if (siblings.timeSpent !== 60000 || siblings.subTaskIds.join() !== [two,one].join())
        throw Error('SIBLINGS');
      await write('move_subtask', {id:two, parentId:id, afterTaskId:null});
      if ((await read('get_task',{id:parentId})).timeSpent !== 0 ||
          (await read('get_task',{id})).timeSpent !== 60000) throw Error('TRANSFER');
      await write('move_subtask', {id:two,parentId,afterTaskId:one});
      await write('convert_to_main_task', {id:one});
      await remove(one);
      const preview = await read('delete_task', {id:parentId, title:run, dryRun:true, expectedSeq:seq});
      const child = await read('get_task',{id:two});
      if (preview.status !== 'preview' || preview.affectedIds.join() !== [parentId,two].join() ||
          !owned.has(two) || child.title !== run || child.parentId !== parentId ||
          child.subTaskIds.length || child.timeSpent !== 60000) throw Error('SCOPE');
      const deleted = await call('delete_task',{id:parentId,title:run,children:[{id:two,title:run}],expectedSeq:seq});
      if (deleted.seq !== ++seq || deleted.data.status !== 'confirmed') throw Error('CASCADE');
      owned.delete(parentId);
      owned.delete(two);
      await verify(seq,'delete_task_tree',parentId,owned);
      if (!live && (await list('list_tasks')).some(t => t.id === parentId || t.id === two)) throw Error('CASCADE');
      await write('schedule_task', { id, dueWithTime: 4070908800000 });
      await write('set_reminder', { id, remindAt: 4070908700000 });
      if (!live) {
        const scheduled = await read('get_task', { id });
        if (scheduled.dueWithTime !== 4070908800000 || scheduled.remindAt !== 4070908700000)
          throw Error('SET_REMINDER');
      }
      await write('remove_reminder', { id });
      if (!live) {
        const dismissed = await read('get_task', { id });
        if (dismissed.dueWithTime !== 4070908800000 || dismissed.remindAt != null) throw Error('REMOVE_REMINDER');
      }
      await write('unschedule_task', { id });
      const checkTime = async ms => {
        const total = await read('get_time_spent', { id });
        const entries = (await list('get_worklog', { from: date, to: date })).filter(row => row.taskId === id);
        if (total.ms !== ms || !isDeepStrictEqual(entries, [{ date, taskId: id, ms }])) throw Error('WORKLOG');
      };
      await write('update_worklog', { id, date, duration: 360000 });
      if (!live) await checkTime(360000);
      await write('remove_time_spent', { id, date, duration: 1000 });
      if (!live) await checkTime(359000);
      await write('round_time_spent', { id, date, roundTo: '5M' });
      if (!live) await checkTime(300000);
      if ((await read('get_task', { id })).timeSpent !== 300000) throw Error('TIME');
      await remove(id);
      const projectId = (await read('list_notes', { projectId: 'INBOX_PROJECT' })).total
        ? await write('create_project', { title: run })
        : 'INBOX_PROJECT';
      const note = () => write('create_note', { projectId, content: run });
      const first = await note(),
        second = await note();
      const todayNotes = async () => (await list('list_notes', { projectId: null })).map(n => n.id);
      const pinned = !live && await todayNotes();
      await write('pin_note', { id: first });
      if (!live && ((await read('get_note', { id: first })).isPinnedToToday !== true ||
          !isDeepStrictEqual(await todayNotes(), [first, ...pinned]))) throw Error('PIN_NOTE');
      await write('unpin_note', { id: first });
      if (!live && ((await read('get_note', { id: first })).isPinnedToToday !== false ||
          !isDeepStrictEqual(await todayNotes(), pinned))) throw Error('UNPIN_NOTE');
      const ordered = await call('reorder_notes', {
        projectId,
        ids: [first, second],
        expectedSeq: seq,
      });
      if (ordered.seq !== ++seq || ordered.data.id !== first) throw Error('ORDER');
      await verify(seq, 'reorder_notes', first, owned);
      if ((await read('list_notes',{projectId})).items.map(n=>n.id).join()!==[first,second].join())
        throw Error('ORDER');
      for (const id of [first, second]) await write('delete_note', { id });
      if (projectId !== 'INBOX_PROJECT')
        await write('delete_project', { id: projectId, title: run });
    }
    if (group === 'all' || group === 'extended' || group === 'flows') {
      const create = { projectId: 'INBOX_PROJECT', title: run };
      const unsent = await read('prepare_task', { ...create, expectedSeq: seq });
      const cancelled = await read('cancel_prepared_task', {operationId:unsent.operationId,expectedSeq:seq});
      if (cancelled.id!==unsent.id || cancelled.operationId!==unsent.operationId ||
          cancelled.status!=='cancelled' || (await read('get_pending_operations')).total)
        throw Error('CANCEL');
      const queued = await read('prepare_task', { ...create, expectedSeq: seq });
      const operationId = queued.operationId;
      if ((await read('sync_status')).pending[0]?.operationId !== operationId) throw Error('QUEUE');
      if (
        (await read('get_pending_operations')).items[0]?.operationId !== operationId ||
        (await read('get_sync_conflicts')).total
      )
        throw Error('QUEUE');
      const peer = await openReader(
        url,
        token,
        password,
        entry,
        live ? live.peer : randomUUID(),
        true,
      );
      try {
        const remote = await peer.callTool({
          name: 'create_task',
          arguments: { ...create, expectedSeq: seq },
        });
        const id = remote.structuredContent?.data?.id;
        if (!id || remote.isError || remote.structuredContent.seq !== ++seq || id === queued.id)
          throw Error('SECOND_AUTHOR');
        owned.add(id);
        await verify(seq, 'create_task', id, owned);
        if ((await read('get_sync_conflicts')).items[0]?.operationId !== operationId)
          throw Error('STALE');
        if ((await read('sync_status')).pending[0]?.status !== 'conflict') throw Error('STALE');
        const stale = await writer.callTool({ name: 'sync_push', arguments: { operationId } });
        if (stale.structuredContent?.error?.code !== 'CONFLICT') throw Error('RETRY');
        const rebased = await read('rebase_prepared_task', { operationId, expectedSeq: seq });
        if (rebased.id !== queued.id || rebased.operationId !== operationId) throw Error('REBASE');
      } finally {
        await peer.close();
      }
      const pushed = await call('sync_push', { operationId });
      if (
        pushed.seq !== ++seq ||
        pushed.data.id !== queued.id ||
        pushed.data.operationId !== operationId ||
        (await read('sync_now')).total
      )
        throw Error('PUSH');
      owned.add(queued.id);
      await verify(seq, 'sync_push', queued.id, owned);
      const another = await read('prepare_task', { ...create, expectedSeq: seq });
      if (owned.has(another.id) || another.operationId === operationId) throw Error('QUEUE');
      const now = await call('sync_now',{operationId:another.operationId});
      if (now.seq!==++seq || now.data.id!==another.id || now.data.operationId!==another.operationId ||
          now.data.status!=='confirmed' || (await read('get_pending_operations')).total) throw Error('PUSH');
      owned.add(another.id);
      await verify(seq,'sync_now',another.id,owned);
      await remove(another.id);
      const copy = await call('duplicate_task', { id: queued.id, expectedSeq: seq });
      if (copy.seq !== ++seq || !copy.data.id || owned.has(copy.data.id)) throw Error('COPY');
      owned.add(copy.data.id);
      await verify(seq, 'duplicate_task', copy.data.id, owned);
      await remove(copy.data.id);
      await remove(queued.id);
      for (const id of owned) await remove(id);
      const beforeBatch = !live && await list('list_tasks');
      let items = [create, create];
      for (const name of [
        'batch_create_tasks',
        'batch_update_tasks',
        'batch_complete_tasks',
        'batch_delete_tasks',
      ]) {
        const preview = await read(name, { expectedSeq: seq, items, dryRun: true });
        if (preview.count !== 2 || preview.status !== 'preview') throw Error('PREVIEW');
        const result = await call(name, { expectedSeq: seq, items });
        seq += 2;
        if (
          result.seq !== seq ||
          result.data.results.length !== 2 ||
          result.data.status !== 'confirmed'
        )
          throw Error('BATCH');
        for (const [i, { id }] of result.data.results.entries()) {
          if (!id) throw Error('ID');
          if (name === 'batch_create_tasks') {
            if (owned.has(id)) throw Error('COLLISION');
            owned.add(id);
          } else if (!owned.has(id) || items[i].id !== id) throw Error('OWNER');
          if (name === 'batch_delete_tasks') owned.delete(id);
          else {
            const t = await read('get_task', { id });
            if (
              t.title !== (name === 'batch_create_tasks' ? run : run + ' edited') ||
              Boolean(t.isDone) !== (name === 'batch_complete_tasks') ||
              t.parentId ||
              t.subTaskIds?.length
            )
              throw Error('STATE');
          }
        }
        items = [...owned].map((id) =>
          name === 'batch_update_tasks' ? { id } : { id, title: run + ' edited' },
        );
        await verify(seq, name, undefined, owned);
      }
      if (!live && !isDeepStrictEqual(await list('list_tasks'), beforeBatch)) throw Error('BATCH_DELETE');
    }
    if (group === 'all' || group === 'extended' || group === 'planner') {
      const date = '2099-02-01';
      const planned = () => read('get_planner', { from: date, to: date });
      if ((await planned()).total) throw Error('OCCUPIED');
      const a = await task(),
        b = await task();
      const sorted = await call('reorder_tasks', { expectedSeq: seq, id: b, afterTaskId: a });
      if (sorted.seq !== ++seq || sorted.data.id !== 'INBOX_PROJECT') throw Error('ORDER');
      await verify(seq, 'reorder_tasks', b, owned);
      const inbox = await read('get_inbox', { limit: 2 });
      if (inbox.items[0]?.id !== a || inbox.items[1]?.id !== b) throw Error('ORDER');
      const today=async()=>{
        const {items,total}=await read('get_today',{limit:100});
        if (total!==items.length) throw Error('SCOPE');
        return items.map(t=>t.id);
      };
      const before=await today();
      for (const id of [a,b]) await write('plan_for_today',{id});
      const pair=(await today()).filter(k=>owned.has(k));
      if (pair.length!==2 || !pair.includes(a) || !pair.includes(b)) throw Error('SCOPE');
      await write('reorder_today',{id:pair[0],afterTaskId:pair[1]});
      if (!isDeepStrictEqual((await today()).filter(k=>owned.has(k)),pair.toReversed())) throw Error('ORDER');
      for (const id of [a,b]) await write('remove_from_today',{id});
      if (!isDeepStrictEqual(await today(),before)) throw Error('CLEANUP');
      if (!live && group==='planner') {
        const project = await write('create_project',{title:run});
        for (const change of [{targetProjectId:project},{targetProjectId:'INBOX_PROJECT'},{date}]) {
          const r = await call('batch_update_tasks',{batchId:randomUUID(),expectedSeq:seq,
            items:[a,b].map(id=>({id,...change}))});
          seq+=2;
          if (r.seq!==seq || r.data.status!=='confirmed') throw Error('BATCH');
          await verify(seq,'batch_update_tasks',undefined,owned);
        }
        await write('delete_project',{id:project,title:run});
      } else for (const id of [a, b]) await write('plan_for_day', { id, date });
      const moved = await call('reorder_planner', {
        date,
        fromIndex: 1,
        toIndex: 0,
        expectedSeq: seq,
      });
      if (moved.seq !== ++seq || moved.data.id !== date) throw Error('ORDER');
      await verify(seq, 'reorder_planner', date, owned);
      if ((await planned()).items[0]?.id !== b) throw Error('ORDER');
      for (const id of [a, b]) {
        await write('unschedule_task', { id });
        await remove(id);
      }
      if ((await planned()).total) throw Error('CLEANUP');
    }
    if (group==='folders' || (group==='menus' && !live)) {
      for (const menuType of ['TAG','PROJECT']) {
        const menu=async()=>{
          const {items,total}=await read('list_menu',{menuType,limit:100});
          if (items.length!==total || total>96) throw Error('SCOPE');
          return items;
        };
        const before=await menu();
        const create=folderId=>write('create_menu_folder',{menuType,id:randomUUID(),folderId,name:run});
        const outer=await create(null);
        const id=await create(outer);
        await write('rename_menu_folder',{menuType,id,name:run+' edited'});
        const nested=(await menu()).find(x=>x.id===id);
        if (nested?.parentId!==outer || nested.name!==run+' edited' || nested.kind!=='FOLDER') throw Error('TREE');
        if (menuType==='TAG') {
          const tag=await write('create_tag',{title:run});
          for (const folderId of [id,null]) {
            await write('move_menu_item',{menuType,id:tag,folderId});
            const items=(await menu()).filter(x=>x.id===tag);
            if (items.length!==1 || items[0].parentId!==folderId) throw Error('TREE');
          }
          await write('delete_tag',{id:tag,title:run});
        }
        await write('delete_menu_folder',{menuType,id,name:run+' edited'});
        await write('delete_menu_folder',{menuType,id:outer,name:run});
        if (!isDeepStrictEqual(await menu(),before)) throw Error('CLEANUP');
      }
    }
    if (group === 'menus') {
      for (const kind of ['tag', 'project']) {
        const menuType = kind.toUpperCase();
        const before = !live && await list('list_menu', { menuType });
        const first = await write('create_' + kind, { title: run });
        const second = await write('create_' + kind, { title: run + ' second' });
        const name = 'reorder_' + kind + 's';
        const result = await call(name, { ids: [second, first], expectedSeq: seq });
        if (result.seq !== ++seq || result.data.id !== kind + 'Tree') throw Error('ORDER');
        await verify(seq, name, [second, first], owned);
        if (!live) {
          const menu = await list('list_menu', { menuType });
          const pair = menu.filter(x => x.id === first || x.id === second);
          const expected = [second, first].map(id => ({ id, parentId: null, kind: menuType }));
          if (!isDeepStrictEqual(pair, expected) ||
              !isDeepStrictEqual(menu.filter(x => x.id !== first && x.id !== second), before))
            throw Error('ORDER_' + name);
        }
        await write('delete_' + kind, { id: first, title: run });
        await write('delete_' + kind, { id: second, title: run + ' second' });
        if (!live && !isDeepStrictEqual(await list('list_menu', { menuType }), before)) throw Error('MENU_CLEANUP');
      }
    }
    if (group === 'all' || group === 'extended' || group === 'timer') {
      const id = await task();
      const start = () => read('start_timer', { id, expectedSeq: seq });
      const cancelled = await start();
      if (!live) {
        for (const [name, args] of [
          ['delete_task', { id, title: run }],
          ['batch_delete_tasks', { items: [{ id, title: run }], dryRun: true }],
          ['create_subtask', { parentId: id, title: run + ' child' }],
        ]) {
          const denied = await callOwned(writer, { name, arguments: { ...args, expectedSeq: seq } }, owned);
          if (denied.structuredContent?.error?.code !== 'CONFLICT') throw Error('TIMER_TARGET');
        }
        if ((await read('get_active_timer')).timer?.sessionId !== cancelled.sessionId)
          throw Error('SESSION');
      }
      await read('cancel_timer', { sessionId: cancelled.sessionId, expectedSeq: seq });
      if ((await read('get_active_timer')).timer) throw Error('CANCEL');
      const { sessionId } = await start();
      if ((await read('get_active_timer')).timer?.sessionId !== sessionId) throw Error('SESSION');
      const result = await call('stop_timer', { sessionId, expectedSeq: seq });
      if (
        result.seq !== ++seq ||
        result.data.duration <= 0 ||
        (await read('get_active_timer')).timer ||
        (await read('get_task', { id })).timeSpent !== result.data.duration
      )
        throw Error('DURATION');
      await verify(seq, 'stop_timer', id, owned);
      await remove(id);
    }
    const after = await read('sync_status');
    if (
      owned.size ||
      base.tasks !== after.tasks ||
      base.tags !== after.tags ||
      base.projects !== after.projects
    )
      throw Error('CLEANUP');
    return seq;
  } finally {
    await writer.close();
  }
}
