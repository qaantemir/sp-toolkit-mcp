import { build } from 'esbuild';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { compareWebState } from '../scripts/cloud-browser.mjs';
import { openReader } from '../scripts/mcp.mjs';

// Only loaded by the browser lab. No production transport or remote URL parameter.
export async function webActions(root, out, lww = false) {
  const file = out + '/lab-actions.mjs';
  await build({
    stdin: {
      resolveDir: root + '/src/app',
      contents: `
      import '@angular/compiler';
      ${lww ? "export {createLWWUpdateOp} from './op-log/sync/lww-update-op.util';" : ''}
      export {TaskSharedActions as task} from './root-store/meta/task-shared.actions';
      export {addSubTask} from './features/tasks/store/task.actions';
      export {PlannerActions} from './features/planner/store/planner.actions';
      export {DEFAULT_TASK} from './features/tasks/task.model';
      export {DEFAULT_PROJECT} from './features/project/project.const';
      export {DEFAULT_TAG} from './features/tag/tag.const';
      export {EMPTY_SIMPLE_COUNTER} from './features/simple-counter/simple-counter.const';
      export {DEFAULT_TASK_REPEAT_CFG} from './features/task-repeat-cfg/task-repeat-cfg.model';
      export {getRepeatableTaskId} from './features/task-repeat-cfg/get-repeatable-task-id.util';
      export {flushYoungToOld,compressArchive} from './features/archive/store/archive.actions';
      export {updateGlobalConfigSection} from './features/config/store/global-config.actions';
      export {addTaskRepeatCfgToTask,updateTaskRepeatCfg} from './features/task-repeat-cfg/store/task-repeat-cfg.actions';
      export {syncTimeSpent} from './features/time-tracking/store/time-tracking.actions';
      export {addProject} from './features/project/store/project.actions';
      export {addTag} from './features/tag/store/tag.actions';
      export {addNote,updateNote,deleteNote} from './features/note/store/note.actions';
      export {addSimpleCounter,setSimpleCounterCounterForDate} from './features/simple-counter/store/simple-counter.actions';
      export {incrementVectorClock} from './core/util/vector-clock';
      export {uuidv7} from './util/uuid-v7';
      export {encrypt,decrypt} from '@sp/sync-core';
      export {SuperSyncUploadOpsRequestSchema as request, SuperSyncUploadOpsResponseSchema as response}
        from '${resolve('vendor/supersync-http-contract.ts')}';
    `,
    },
    outfile: file,
    format: 'esm',
    platform: 'node',
    target: 'es2023',
    define: {window:'undefined', 'window.SUPAndroid':'false', 'window.SUPFDroid':'false'},
    bundle: true,
    packages: 'external',
    drop: ['console', 'debugger'],
  });
  return import(pathToFileURL(file));
}

export async function roundtrip({root,out,token,password,pull,latest,app,compare,report,reader}) {
  const lww = process.argv[3] === '--lww';
  const sp = await webActions(root, out, lww);
  const run = `lab_${randomUUID()}`;
  const projectId = run + '_p',
    tagId = run + '_g',
    taskId = run + '_t',
    noteId = run + '_n',
    counterId = run + '_c';
  const owned = new Set();
  const stamped = new Set();
  const rule = run + '_repeat';
  const dueDay = '2099-03-03';
  const occurrence = sp.getRepeatableTaskId(rule, dueDay);
  const archivedId = run + '_archive';
  const clientId = run;
  const read = async (name, args, check) => {
    const r = await reader.callTool({ name, arguments: args });
    if (r.isError || r.structuredContent?.seq !== latest.seq || !check(r.structuredContent.data)) {
      report('LAB_QUERY_MISMATCH', name, latest.seq);
      throw Error('LAB_REPLAY');
    }
  };
  const base = await pull();
  if (
    base.seq !== latest.seq ||
    !base.state.task.ids.length ||
    [
      base.state.task,
      base.state.project,
      base.state.note,
      base.state.tag,
      base.state.simpleCounter,
    ].some((group) => !group || group.ids.some((id) => id.startsWith(run)))
  )
    throw Error('LAB_BASE');

  const opsUrl = 'http://127.0.0.1:19876/api/sync/ops';
  const post = async (body) => {
    const r = await fetch(opsUrl, {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(15000),
      body,
    });
    if (!r.ok) throw Error('LAB_HTTP');
    return sp.response.parse(await r.json());
  };
  const send = async (label, action, verify, repeat = false) => {
    const { type, meta, ...actionPayload } = action;
    const { entityType, opType } = meta;
    const entityId = meta.entityId ?? meta.entityIds?.[0];
    if (meta.entityIds && (meta.entityIds.length !== 1 || meta.entityIds[0] !== entityId))
      throw Error('LAB_SCOPE');
    const ownedFlush =
      type === sp.flushYoungToOld.type &&
      entityType === 'ALL' &&
      opType === 'BATCH' &&
      owned.has(archivedId) &&
      latest.state.archiveYoung.task.ids[0] === archivedId &&
      latest.state.archiveYoung.task.ids.length === 1 &&
      latest.state.archiveOld.task.ids.length === 0 &&
      [latest.state.archiveYoung, latest.state.archiveOld].every((a) =>
        ['project', 'tag'].every((k) => Object.keys(a.timeTracking[k]).length === 0),
      );
    const split = label==='legacy-settings' && type===sp.updateGlobalConfigSection.type &&
      entityType==='GLOBAL_CONFIG' && opType==='UPD' && entityId==='misc' &&
      actionPayload.sectionKey==='misc' && actionPayload.sectionCfg.taskNotesTpl===run;
    if (
      !meta.isPersistent ||
      (!ownedFlush && !split &&
        !(entityId?.startsWith(run + '_') || (entityId === occurrence && owned.has(rule)))) ||
      (!ownedFlush && !split && (opType === 'CRT') === owned.has(entityId)) ||
      (opType === 'DEL' && entityId !== noteId)
    )
      throw Error('LAB_SCOPE');
    const prior = await pull(latest);
    if (prior.seq !== latest.seq) throw Error('LAB_STALE');
    const id = sp.uuidv7();
    const entityChanges =
      type === sp.syncTimeSpent.type
        ? [{ entityType, entityId, opType, changes: actionPayload }]
        : [];
    const op = {
      id,
      clientId,
      actionType: type,
      entityType,
      opType,
      entityId,
      entityIds: ownedFlush ? undefined : [entityId],
      timestamp: Date.now(),
      // This unchanged counter action crosses the v3 → v4 compatibility barrier.
      schemaVersion: split ? 1 : label === 'counter-value' ? 3 : 4,
      vectorClock: sp.incrementVectorClock(prior.clock, clientId),
      isPayloadEncrypted: true,
      payload: await sp.encrypt(JSON.stringify({ actionPayload, entityChanges }), password),
    };
    const body = JSON.stringify(
      sp.request.parse({
        clientId,
        ops: [op],
        requestId: randomUUID(),
        lastKnownServerSeq: prior.seq,
      }),
    );
    if (label === 'rename') {
      // Discard the response, reconcile by operation ID instead of issuing a new edit.
      await post(body);
      const recovered = await pull(prior);
      if (recovered.seq !== prior.seq + 1 || !recovered.seen.has(id) || !verify(recovered.state))
        throw Error('LAB_REPLAY');
      await app.sync.syncAndWait();
      await compare(recovered);
      latest = recovered;
      report('LAB_RECOVERED', label, latest.seq);
      return;
    }
    const reply = await post(body);
    const ack = reply.results[0];
    if (
      reply.results.length !== 1 ||
      ack.opId !== id ||
      !ack.accepted ||
      ack.serverSeq !== prior.seq + 1
    )
      throw Error('LAB_ACK');
    if (repeat) {
      const again = await post(body);
      if (again.latestSeq !== ack.serverSeq || again.results[0]?.opId !== id)
        throw Error('LAB_DUPLICATE');
    }
    const next = await pull(prior);
    if (next.seq !== ack.serverSeq || !next.seen.has(id) || !verify(next.state))
      throw Error('LAB_REPLAY');
    if (opType === 'CRT') owned.add(entityId);
    if (opType === 'DEL') owned.delete(entityId);
    await app.sync.syncAndWait();
    if (stamped.size) await compareWebState(app.page,next.state,'lww',stamped);
    else await compare(next);
    latest = next;
    report('LAB_ACCEPTED_AND_COMPARED', label, next.seq);
  };
  const created = Date.now();
  await send(
    'project',
    sp.addProject({ project: { ...sp.DEFAULT_PROJECT, id: projectId, title: run, created } }),
    (s) => s.project.entities[projectId]?.title === run,
    true,
  );
  await send(
    'tag',
    sp.addTag({ tag: { ...sp.DEFAULT_TAG, id: tagId, title: run, created } }),
    (s) => s.tag.entities[tagId]?.title === run,
  );
  const task = { ...sp.DEFAULT_TASK, id: taskId, title: run, created, projectId, tagIds: [tagId] };
  await send(
    'task',
    sp.task.addTask({
      task,
      workContextId: projectId,
      workContextType: 'PROJECT',
      isAddToBottom: false,
      isAddToBacklog: false,
    }),
    (s) =>
      s.project.entities[projectId].taskIds.includes(taskId) &&
      s.tag.entities[tagId].taskIds.includes(taskId),
  );
  for (const [label, changes] of [
    ['rename', { title: run + ' edited' }],
    ['complete', { isDone: true, doneOn: Date.now() }],
    ['reopen', { isDone: false }],
  ]) {
    await send(label, sp.task.updateTask({ task: { id: taskId, changes } }), (s) =>
      Object.entries(changes).every(([k, v]) => s.task.entities[taskId][k] === v),
    );
  }
  const dueWithTime = Date.now() + 3 * 86400000;
  await send(
    'schedule',
    sp.task.scheduleTaskWithTime({
      task: latest.state.task.entities[taskId],
      dueWithTime,
      isMoveToBacklog: false,
    }),
    (s) => s.task.entities[taskId].dueWithTime === dueWithTime,
  );
  await send(
    'unschedule',
    sp.task.unscheduleTask({ id: taskId }),
    (s) => !s.task.entities[taskId].dueWithTime,
  );
  const note = {
    id: noteId,
    projectId,
    created,
    modified: created,
    isPinnedToToday: false,
    content: run,
  };
  await send('note', sp.addNote({ note }), (s) => s.note.entities[noteId]?.content === run);
  await send(
    'edit-note',
    sp.updateNote({
      note: { id: noteId, changes: { content: run + ' edited', modified: Date.now() } },
    }),
    (s) => s.note.entities[noteId]?.content === run + ' edited',
  );
  await send(
    'counter',
    sp.addSimpleCounter({
      simpleCounter: { ...sp.EMPTY_SIMPLE_COUNTER, id: counterId, title: run },
    }),
    (s) => s.simpleCounter.entities[counterId]?.title === run,
  );
  const date = '2026-03-01';
  await send(
    'time',
    sp.syncTimeSpent({ taskId, date, duration: 60000 }),
    (s) => s.task.entities[taskId].timeSpentOnDay[date] === 60000,
    true,
  );
  await send(
    'repeat',
    sp.addTaskRepeatCfgToTask({
      taskId,
      taskRepeatCfg: {
        ...sp.DEFAULT_TASK_REPEAT_CFG,
        id: rule,
        title: run,
        projectId,
        repeatCycle: 'DAILY',
        startDate: '2099-03-01',
        lastTaskCreationDay: '2099-03-01',
        lastTaskCreation: new Date('2099-03-01T12:00:00').getTime(),
        isPaused: false,
      },
    }),
    (s) => s.task.entities[taskId].repeatCfgId === rule,
  );
  await send(
    'repeat-interval',
    sp.updateTaskRepeatCfg({ taskRepeatCfg: { id: rule, changes: { repeatEvery: 2 } } }),
    (s) => s.taskRepeatCfg.entities[rule].repeatEvery === 2,
  );
  await send(
    'repeat-instance',
    sp.task.addTask({
      task: {
        ...sp.DEFAULT_TASK,
        id: occurrence,
        repeatCfgId: rule,
        dueDay,
        created: new Date(`${dueDay}T12:00:00`).getTime(),
        projectId,
        title: run,
      },
      workContextType: 'PROJECT',
      workContextId: projectId,
      isAddToBottom: false,
      isAddToBacklog: false,
    }),
    (s) =>
      s.task.entities[occurrence]?.repeatCfgId === rule &&
      s.project.entities[projectId].taskIds.includes(occurrence),
  );
  await send(
    'repeat-cursor',
    sp.updateTaskRepeatCfg({
      taskRepeatCfg: {
        id: rule,
        changes: {
          lastTaskCreationDay: dueDay,
          lastTaskCreation: new Date(`${dueDay}T12:00:00`).getTime(),
        },
      },
    }),
    (s) => s.taskRepeatCfg.entities[rule].lastTaskCreationDay === dueDay,
  );
  await send(
    'counter-value',
    sp.setSimpleCounterCounterForDate({ id: counterId, date, newVal: 3 }),
    (s) => s.simpleCounter.entities[counterId]?.countOnDay[date] === 3,
  );
  // Read through a separate stdio process while the original client's fixtures still exist.
  const only = id => r => r.total === 1 && r.items[0]?.id === id;
  const period = { from: date, to: date };
  const minute = r => r.ms === 60000 && r.entries === 1;
  await read('search_notes', { query: run.toUpperCase() }, only(noteId));
  await read('search_tasks', { query: run }, r =>
    r.total === 2 && [taskId, occurrence].every(id => r.items.some(t => t.id === id)));
  await read('get_overdue', {}, r => r.total === 0);
  await read('get_upcoming', {}, r => r.items.some(t => t.id === occurrence && t.dueDay === dueDay));
  await read('get_tag', { id: tagId }, r => r.id === tagId && r.title === run);
  await read('list_recurring_tasks', {}, only(rule));
  await read('get_habit_streak', { id: counterId }, r => r.streak === 0);
  await read('get_time_spent', { id: taskId }, r => r.ms === 60000);
  await read('get_daily_stats', { date }, minute);
  await read('get_project_stats', { ...period, id: projectId }, minute);
  await read('get_tag_stats', { ...period, id: tagId }, minute);
  await read('get_worklog', period, r => r.total === 1 && r.items[0].taskId === taskId && r.items[0].ms === 60000);
  await read('list_issue_providers', {}, r => r.total === 0);
  await read('list_plugins', {}, r => r.total === 0);
  await read('get_plugin_storage_stats', {}, r => r.entries === 0 && r.plugins === 0);
  await read('list_legacy_reminders', {}, r => r.total === 0);
  await read('get_schema_version', {}, r => r.schemaVersion === 4);
  await read('get_last_sync', {}, r => r.seq === latest.seq && r.receivedAt === latest.receivedAt);
  await read('list_devices', {}, r => r.devices.some(d => d.clientId === clientId));
  await read('get_server_status', {}, r => r.latestSeq === latest.seq && r.storageUsedBytes > 0);
  await read('list_restore_points', { limit: 1 }, r =>
    r.restorePoints.length === 1 && r.restorePoints[0].serverSeq === 1 && r.restorePoints[0].type === 'SYNC_IMPORT');
  report('LAB_QUERY_MATCH', latest.seq);
  const ownedNote = latest.state.note.entities[noteId];
  if (ownedNote?.content !== run + ' edited' || ownedNote.projectId !== projectId)
    throw Error('LAB_SCOPE');
  await send(
    'delete-own-note',
    sp.deleteNote({ note: ownedNote, id: noteId, projectId, isPinnedToToday: false }),
    (s) => !s.note.entities[noteId] && !s.project.entities[projectId].noteIds.includes(noteId),
  );
  const timestamp = Date.now();
  const doneOn = timestamp - (lww ? 366 : 22) * 86400000;
  const oldTask = {
    id: archivedId,
    projectId,
    title: run,
    ...(lww && { notes: run + ' archive note' }),
    created: doneOn - 60000,
    doneOn,
    isDone: true,
    subTaskIds: [],
    tagIds: [],
    attachments: [],
    timeEstimate: 0,
    timeSpent: 60000,
    timeSpentOnDay: { [new Date(doneOn).toISOString().slice(0, 10)]: 60000 },
  };
  await send(
    'archive-fixture',
    sp.task.addTask({
      task: oldTask,
      workContextType: 'PROJECT',
      workContextId: projectId,
      isAddToBottom: false,
      isAddToBacklog: false,
    }),
    (s) => s.task.entities[archivedId]?.doneOn === doneOn,
  );
  await send(
    'archive-young',
    sp.task.moveToArchive({ tasks: [{ ...oldTask, subTasks: [] }] }),
    (s) =>
      s.archiveYoung.task.entities[archivedId]?.timeSpent === 60000 && !s.task.entities[archivedId],
  );
  await send(
    'archive-flush',
    sp.flushYoungToOld({ timestamp }),
    (s) =>
      [s.archiveYoung, s.archiveOld].every((a) => a.lastTimeTrackingFlush === timestamp) &&
      !s.archiveYoung.task.ids.length &&
      s.archiveOld.task.entities[archivedId]?.timeSpent === 60000,
  );
  const stamps = await app.page.evaluate(async (id) => {
    const read = (request) =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(Error());
      });
    const db = await read(indexedDB.open('SUP_OPS'));
    try {
      return await Promise.all(
        ['archive_young', 'archive_old'].map(async (name) => {
          const row = await read(db.transaction(name).objectStore(name).get('current'));
          return [
            row?.data?.lastTimeTrackingFlush,
            row?.data?.task.ids,
            row?.data?.task.entities[id]?.timeSpent,
          ];
        }),
      );
    } finally {
      db.close();
    }
  }, archivedId);
  if (
    !stamps.every(([value]) => value === timestamp) ||
    stamps[0][1].length ||
    stamps[1][1].length !== 1 ||
    stamps[1][1][0] !== archivedId ||
    stamps[1][2] !== 60000
  )
    throw Error('LAB_REPLAY');
  report('ARCHIVE_DB_MATCH', latest.seq);
  await read('list_archived_tasks', {}, only(archivedId));
  await read('search_archive', { query: run.toUpperCase() }, only(archivedId));
  await read('get_archived_task', { id: archivedId }, r => r.timeSpent === 60000 && r.doneOn === doneOn);
  report('ARCHIVE_QUERY_MATCH', latest.seq);
  const disabled = !latest.state.globalConfig.misc.isDisableAnimations;
  await send('legacy-settings',sp.updateGlobalConfigSection({
    sectionKey:'misc',sectionCfg:{isDisableAnimations:disabled,taskNotesTpl:run},
  }),s=>s.globalConfig.misc.isDisableAnimations===disabled && s.globalConfig.tasks.notesTemplate===run);
  const match=await app.page.evaluate(({run,disabled})=>{
    let value;
    window.__e2eTestHelpers.store.subscribe(s=>value=s.globalConfig).unsubscribe();
    return value.misc.isDisableAnimations===disabled && value.tasks.notesTemplate===run;
  },{run,disabled});
  const fresh=await pull();
  if (!match || fresh.seq!==latest.seq || fresh.state.globalConfig.tasks.notesTemplate!==run ||
      fresh.state.globalConfig.misc.isDisableAnimations!==disabled) throw Error('LAB_REPLAY');
  report('MIGRATED_SETTINGS_MATCH',latest.seq);
  if (lww) {
    const newNote = { ...note, id: run + '_winner' };
    await send('winner-note', sp.addNote({note:newNote}), s => s.note.entities[newNote.id]?.content === run);
    const winner = async (type, key, id, fields, mode = 'patch', omitType = false) => {
      const current = latest.state[key].entities[id];
      if (!current || !owned.has(id) || !id.startsWith(run + '_')) throw Error('LAB_SCOPE');
      const data = mode === 'replace' ? {...current,...fields} : fields;
      if (omitType) delete data.type;
      const delta = sp.createLWWUpdateOp(type, id, data,
        clientId, sp.incrementVectorClock(latest.clock, clientId), Date.now(), mode, undefined, true);
      const op = {...delta, isPayloadEncrypted:true, payload:await sp.encrypt(JSON.stringify(delta.payload), password)};
      const body = sp.request.parse({clientId,ops:[op],requestId:randomUUID(),lastKnownServerSeq:latest.seq});
      const reply = await post(JSON.stringify(body));
      const [ack] = reply.results;
      if (reply.results.length !== 1 || !ack.accepted || ack.opId !== op.id || ack.serverSeq !== latest.seq+1)
        throw Error('LAB_ACK');
      await app.sync.syncAndWait();
      latest = await pull(latest);
      const expected = latest.state[key].entities[id];
      if (latest.seq !== ack.serverSeq || !latest.seen.has(op.id) ||
          !Object.entries(fields).every(([f,v]) => JSON.stringify(expected[f]) === JSON.stringify(v)))
        throw Error('LAB_REPLAY');
      stamped.add(id);
      await compareWebState(app.page, latest.state, 'lww', stamped);
      report('LWW_MATCH', type, mode, latest.seq);
    };
    await winner('TASK','task',taskId,{priority:3,notes:'Retain this note',tagIds:[]});
    await winner('TASK','task',taskId,{priority:undefined,tagIds:[tagId]});
    await winner('TASK','task',taskId,{title:run+' winner'},'replace');
    await winner('PROJECT','project',projectId,{title:run+' renamed'});
    await winner('TAG','tag',tagId,{title:run+' renamed'});
    await winner('NOTE','note',newNote.id,{projectId:null,isPinnedToToday:true});
    await winner('NOTE','note',newNote.id,{projectId,isPinnedToToday:false,content:'Moved'},'replace');
    await winner('SIMPLE_COUNTER','simpleCounter',counterId,{countOnDay:{[date]:5}},'replace');
    await winner('TASK_REPEAT_CFG','taskRepeatCfg',rule,{title:run+' rule'});
    await winner('SIMPLE_COUNTER','simpleCounter',counterId,{title:run+' preserved'},'replace',true);
    const cold = await pull();
    if (cold.seq !== latest.seq || cold.state.task.entities[taskId].notes !== 'Retain this note' ||
        cold.state.simpleCounter.entities[counterId].type !== sp.EMPTY_SIMPLE_COUNTER.type ||
        cold.state.task.entities[taskId].priority !== undefined ||
        cold.state.project.entities[projectId].noteIds[0] !== newNote.id) throw Error('LAB_REPLAY');
    await compareWebState(app.page, cold.state, 'lww', stamped);
    report('LWW_COLD_MATCH', cold.seq);

    // Compression affects both stores without an ID filter. Only our single leaf may exist.
    const { archiveYoung, archiveOld } = latest.state;
    if (!owned.has(archivedId) || !owned.has(projectId) || !oldTask.notes ||
        !isDeepStrictEqual(archiveYoung.task, { ids: [], entities: {} }) ||
        !isDeepStrictEqual(archiveOld.task, {
          ids: [archivedId], entities: { [archivedId]: { ...oldTask, subTasks: [] } },
        }) ||
        ![archiveYoung, archiveOld].every(a => a.lastTimeTrackingFlush === timestamp &&
          isDeepStrictEqual(a.timeTracking, { project: {}, tag: {} }))) throw Error('LAB_SCOPE');
    const compareArchives = cursor =>
      compareWebState(app.page, cursor.state, 'archive_task_compress', stamped);
    const checkProjection = async (compressed) => {
      await read('list_archived_tasks', {}, only(archivedId));
      await read('get_archived_task', { id: archivedId }, r =>
        r.id === archivedId && r.projectId === projectId && r.title === run &&
        r.doneOn === doneOn && r.timeSpent === 60000 && r.isDone &&
        (compressed ? !Object.hasOwn(r, 'notes') : r.notes === oldTask.notes));
      const [day] = Object.keys(oldTask.timeSpentOnDay);
      await read('get_worklog', { from: day, to: day }, r =>
        isDeepStrictEqual(r.items.filter(t => t.taskId === archivedId),
          [{ taskId: archivedId, date: day, ms: 60000 }]));
    };
    await compareArchives(latest);
    await checkProjection(false);
    const now = Date.now();
    const actionPayload = { timestamp: now, oneYearAgoTimestamp: now - 365 * 86400000 };
    if (doneOn >= actionPayload.oneYearAgoTimestamp || (await pull(latest)).seq !== latest.seq)
      throw Error('LAB_STALE');
    const expected = structuredClone(latest.state);
    delete expected.archiveOld.task.entities[archivedId].notes;
    await app.page.evaluate(a => window.__e2eTestHelpers.store.dispatch(a),
      sp.compressArchive(actionPayload));
    await app.sync.syncAndWait();

    const result = await fetch(`${opsUrl}?sinceSeq=${latest.seq}&limit=2`, {
      headers: { Authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (!result.ok) throw Error('LAB_HTTP');
    const { ops, latestSeq, hasMore } = await result.json();
    const op = ops[0]?.op;
    if (ops.length !== 1 || hasMore || latestSeq !== latest.seq + 1 || ops[0].serverSeq !== latestSeq ||
        op.actionType !== sp.compressArchive.type || op.entityType !== 'ALL' || op.opType !== 'BATCH' ||
        op.entityId !== undefined || op.entityIds !== undefined || op.schemaVersion !== 4 ||
        !op.isPayloadEncrypted || !isDeepStrictEqual(JSON.parse(await sp.decrypt(op.payload, password)),
          { actionPayload, entityChanges: [] })) throw Error('LAB_ACK');
    latest = await pull(latest);
    if (latest.seq !== latestSeq || !latest.seen.has(op.id) || !isDeepStrictEqual(latest.state, expected))
      throw Error('LAB_REPLAY');
    await compareArchives(latest);
    report('ARCHIVE_COMPRESS_DB_MATCH', latest.seq);
    await checkProjection(true);
    report('ARCHIVE_COMPRESS_QUERY_MATCH', latest.seq);

    const rebuilt = await pull();
    if (rebuilt.seq !== latest.seq || !isDeepStrictEqual(rebuilt.seen, latest.seen) ||
        !isDeepStrictEqual(rebuilt.clock, latest.clock) ||
        !isDeepStrictEqual(rebuilt.state.archiveYoung, expected.archiveYoung) ||
        !isDeepStrictEqual(rebuilt.state.archiveOld, expected.archiveOld)) throw Error('LAB_REPLAY');
    await compareArchives(rebuilt);
    await read('sync_pull', { rebuild: true }, r => r.seq === rebuilt.seq);
    await checkProjection(true);
    report('ARCHIVE_COMPRESS_COLD_MATCH', rebuilt.seq);
    // Imported rules predate lastTaskCreationDay. Only the next real generation writes it.
    const writer=await openReader('http://127.0.0.1:19876',token,password,undefined,randomUUID());
    try {
      for (const [suffix,anchor,date] of [
        ['end',{monthlyLastDay:true},'2032-02-29'],
        ['second',{monthlyWeekOfMonth:2,monthlyWeekday:1},'2032-02-09'],
        ['last',{monthlyWeekOfMonth:-1,monthlyWeekday:5},'2032-02-27'],
      ]) {
        const id=`${run}_${suffix}`, source=`${id}_source`;
        const stamp=new Date('2032-01-31T12:00:00').getTime();
        await send('legacy-source',sp.task.addTask({
          task:{...sp.DEFAULT_TASK,id:source,created:stamp,projectId,title:run,dueDay:'2032-01-31'},
          workContextType:'PROJECT',workContextId:projectId,isAddToBottom:false,isAddToBacklog:false,
        }), s=>s.task.entities[source]?.created===stamp);
        const cfg={...sp.DEFAULT_TASK_REPEAT_CFG,id,projectId,title:run,tagIds:[],repeatCycle:'MONTHLY',
          repeatEvery:1,startDate:'2032-01-12',lastTaskCreation:stamp,isPaused:false,...anchor};
        delete cfg.lastTaskCreationDay;
        await send('legacy-rule',sp.addTaskRepeatCfgToTask({taskId:source,taskRepeatCfg:cfg}),
          s=>s.task.entities[source]?.repeatCfgId===id && !s.taskRepeatCfg.entities[id].lastTaskCreationDay);
        const copy=sp.getRepeatableTaskId(id,date);
        for(const count of [2,0]) {
          const r=await writer.callTool({name:'generate_occurrence',arguments:{id,date,expectedSeq:latest.seq}});
          if(r.isError || r.structuredContent.data.count!==count || r.structuredContent.seq!==latest.seq+count)
            throw Error('LAB_ACK');
          latest=await pull();
          if(latest.seq!==r.structuredContent.seq || latest.state.task.entities[copy]?.dueDay!==date ||
            latest.state.taskRepeatCfg.entities[id].lastTaskCreationDay!==date) throw Error('LAB_REPLAY');
        }
        await app.sync.syncAndWait();
        await compareWebState(app.page,latest.state,'lww',stamped);
        report('LEGACY_MONTH_MATCH',suffix,latest.seq);
      }
    } finally {await writer.close()}
  }
  return latest;
}
