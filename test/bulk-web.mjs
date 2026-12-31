import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { build } from 'esbuild';

function match(actual, expected) {
  if (!isDeepStrictEqual(actual, expected)) throw Error('LAB_REPLAY');
}

// Match the IDs pulled from SuperSync to local SP writes, including no-op duplicate skips.
async function localTypes(ids) {
  const read = (request) => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(Error('LAB_REPLAY'));
  });
  const db = await read(indexedDB.open('SUP_OPS'));
  try {
    const archives = ['archive_young', 'archive_old'];
    const tx = db.transaction(['ops', ...archives]);
    const index = tx.objectStore('ops').index('byId');
    const [rows, ...stored] = await Promise.all([
      Promise.all(ids.map((id) => read(index.get(id)))),
      ...archives.map((name) => read(tx.objectStore(name).get('current'))),
    ]);
    for (const row of stored)
      if (row && (row.data.task.ids.length || Object.keys(row.data.task.entities).length))
        throw Error('LAB_SCOPE');
    return rows.map((row) => row?.source === 'local' && (row.op.actionType ?? row.op.a));
  } finally {
    db.close();
  }
}

export async function seedBulk(root, out, app, ordering = false) {
  if (
    process.env.SUPERSYNC_E2E_URL !== 'http://127.0.0.1:19876' ||
    new URL(app.page.url()).origin !== 'http://localhost:4242'
  ) throw Error('LAB_SCOPE');

  const file = out + '/bulk-actions.mjs';
  await build({
    stdin: {
      resolveDir: root + '/src/app',
      contents: `
        import '@angular/compiler';
        export { TaskSharedActions as task } from './root-store/meta/task-shared.actions';
        export { DEFAULT_TASK } from './features/tasks/task.model';
        export { __updateMultipleTaskSimple, addSubTask, moveSubTaskUp } from './features/tasks/store/task.actions';
        export { DEFAULT_TAG } from './features/tag/tag.const';
        export { addTag, deleteTag, deleteTags, updateTagOrder, updateAdvancedConfigForTag } from './features/tag/store/tag.actions';
        export { DEFAULT_PROJECT } from './features/project/project.const';
        export * from './features/project/store/project.actions';
        export { addSection, addTaskToSection } from './features/section/store/section.actions';
        export * from './features/work-context/store/work-context-meta.actions';
        export { DEFAULT_TASK_REPEAT_CFG } from './features/task-repeat-cfg/task-repeat-cfg.model';
        export * from './features/task-repeat-cfg/store/task-repeat-cfg.actions';
        export { decodeActionType } from './op-log/persistence/compact/action-type-codes';
      `,
    },
    outfile: file, format: 'esm', platform: 'node', bundle: true, packages: 'external', drop: ['console'],
  });
  const sp = await import(pathToFileURL(file));
  // Local-only import creator, before the first sync of a fresh lab account.
  const unlinked = Array.from({length:ordering ? 0 : 3}, () => `bulk_${randomUUID()}`);
  const backlog = ordering ? `order_${randomUUID()}` : undefined;
  const rules = unlinked.map(id => ({
    ...sp.DEFAULT_TASK_REPEAT_CFG, id, projectId:'INBOX_PROJECT', title:id,
    isPaused:true, startDate:'2099-01-01',
  }));
  await app.page.evaluate(actions => {
    const store = window.__e2eTestHelpers.store;
    let slice;
    store.subscribe(s => { slice=s.taskRepeatCfg; }).unsubscribe();
    if (slice.ids.length) throw Error('LAB_SCOPE');
    for (const action of actions) store.dispatch(action);
  }, ordering ? [sp.addProject({project:{...sp.DEFAULT_PROJECT,id:backlog,title:backlog,isEnableBacklog:true}})]
    : rules.map(taskRepeatCfg => sp.upsertTaskRepeatCfg({taskRepeatCfg})));
  return args => bulkWeb({sp, app, unlinked, backlog, ...args});
}

async function bulkWeb({ sp, app, unlinked, backlog, latest, pull, compare, report }) {
  const seed = Object.values(latest.state.task.entities);
  const parent = seed.find((t) => ['A-probe-Synthetic', 'Synthetic'].includes(t.title));
  const child = seed.find((t) => t.title === 'Child');
  const projectId = 'INBOX_PROJECT';
  if (
    seed.length !== 2 || !parent || !child || child.parentId !== parent.id ||
    !isDeepStrictEqual(parent.subTaskIds, [child.id]) ||
    seed.some((t) => t.projectId !== projectId || t.repeatCfgId || t.isDone || t.tagIds.length) ||
    !isDeepStrictEqual(latest.state.taskRepeatCfg?.ids,unlinked) ||
    unlinked.some(id=>latest.state.taskRepeatCfg.entities[id]?.title!==id) ||
    latest.state.archiveYoung?.task.ids.length !== 0 || latest.state.archiveOld?.task.ids.length !== 0
  ) throw Error('LAB_SCOPE');
  const initial = latest.state;
  const step = async (action, verify, ...effects) => {
    await app.page.evaluate((a) => window.__e2eTestHelpers.store.dispatch(a), action);
    await app.sync.syncAndWait();
    const next = await pull(latest);
    match(next.seq, latest.seq + 1 + effects.length);
    const ids = [...next.seen].filter((id) => !latest.seen.has(id));
    const types = await app.page.evaluate(localTypes, ids);
    match(types.map(sp.decodeActionType), [action.type, ...effects]);
    match(next.state.archiveYoung, initial.archiveYoung);
    match(next.state.archiveOld, initial.archiveOld);
    verify(next.state);
    await compare(next);
    latest = next;
    report('SP_BULK_MATCH', action.type, latest.seq);
  };

  if (backlog) {
    const project = s => s.project.entities[backlog];
    if (!project(initial)?.isEnableBacklog || project(initial).title !== backlog ||
        project(initial).taskIds.length || project(initial).backlogTaskIds.length) throw Error('LAB_SCOPE');
    const tagId = backlog+'_tag', sectionId = backlog+'_section';
    const [a,b,c] = ['a','b','c'].map(x=>backlog+'_'+x);
    await step(sp.addTag({tag:{...sp.DEFAULT_TAG,id:tagId,title:tagId}}),s=>match(s.tag.entities[tagId].taskIds,[]));
    for (const id of [a,b,c]) {
      await step(sp.task.addTask({
        task:{...sp.DEFAULT_TASK,id,projectId:backlog,title:id,tagIds:[tagId]},
        workContextId:backlog,workContextType:'PROJECT',isAddToBottom:true,isAddToBacklog:false,isIgnoreShortSyntax:true,
      }),s=>match(s.task.entities[id].tagIds,[tagId]));
    }
    const anchor = (taskId,afterTaskId) => ({workContextId:backlog, taskId, afterTaskId});
    const lists = (main,queue) => s => match([project(s).taskIds,project(s).backlogTaskIds],[main,queue]);
    await step(sp.moveProjectTaskToBacklogList(anchor(a,null)),lists([b,c],[a]));
    await step(sp.moveProjectTaskToBacklogList(anchor(b,a)),lists([c],[a,b]));
    await step(sp.moveProjectTaskToBacklogList(anchor(c,b)),lists([],[a,b,c]));
    for (const [direction,taskId,shown,order] of [
      ['Up',c,[a,c],[c,a,b]], ['Down',c,[c,b],[a,b,c]],
      ['ToTop',c,[a,b,c],[c,a,b]], ['ToBottom',c,[c,a,b],[a,b,c]],
    ]) await step(sp[`moveProjectTask${direction}InBacklogList`]({
      workContextId:backlog,taskId,doneBacklogTaskIds:shown,
    }),lists([],order));
    // TaskRelatedModelEffects emits the completion action even for an already open task.
    await step(sp.moveProjectTaskToRegularList({...anchor(a,null),src:'BACKLOG',target:'UNDONE'}),s=>{
      lists([a],[b,c])(s);
      match(s.task.entities[a].isDone,false);
    },sp.task.updateTask.type);
    await step(sp.moveAllProjectBacklogTasksToRegularList({projectId:backlog}),lists([a,b,c],[]));
    const tagOrder = latest.state.tag.entities[tagId].taskIds;
    match(tagOrder.toSorted(),[a,b,c]);
    await step(sp.moveTaskUpInTodayList({workContextId:tagId,workContextType:'TAG',taskId:tagOrder[2],
      doneTaskIds:[tagOrder[0],tagOrder[2]]}),s=>{
      match(s.tag.entities[tagId].taskIds,[tagOrder[2],tagOrder[0],tagOrder[1]]);
      lists([a,b,c],[])(s);
    });
    await step(sp.addSection({section:{id:sectionId,contextType:'PROJECT',contextId:backlog,
      title:sectionId,isExpanded:true,taskIds:[]}}),s=>match(s.section.entities[sectionId].taskIds,[]));
    for (const taskId of [a,c])
      await step(sp.addTaskToSection({sectionId,taskId,sourceSectionId:null,afterTaskId:null}),
        s=>match(s.section.entities[sectionId].taskIds,taskId===a?[a]:[c,a]));
    await step(sp.moveTaskToBottomInTodayList({workContextId:backlog,workContextType:'PROJECT',
      taskId:a,doneTaskIds:[a,b,c]}),s=>{
      lists([b,c,a],[])(s);
      match(s.section.entities[sectionId].taskIds,[c,a]);
    });
    await step(sp.moveTaskUpInTodayList({workContextId:backlog,workContextType:'PROJECT',
      taskId:a,doneTaskIds:[c,a]}),s=>{
      lists([b,a,c],[])(s);
      match(s.section.entities[sectionId].taskIds,[a,c]);
    });
    const sibling = backlog+'_sibling', rule = backlog+'_rule';
    await step(sp.addSubTask({parentId:parent.id,isIgnoreShortSyntax:true,
      task:{...sp.DEFAULT_TASK,id:sibling,projectId,parentId:parent.id,title:sibling}}),
      s=>match(s.task.entities[parent.id].subTaskIds,[child.id,sibling]));
    const taskRepeatCfg = {...sp.DEFAULT_TASK_REPEAT_CFG,id:rule,title:parent.title,projectId,
      quickSetting:'MONDAY_TO_FRIDAY',repeatCycle:'WEEKLY',shouldInheritSubtasks:true,
      startDate:'2099-03-07',repeatUntilDay:'2099-03-08',isPaused:true};
    const titles = s => s.taskRepeatCfg.entities[rule].subTaskTemplates.map(t=>t.title);
    await step(sp.addTaskRepeatCfgToTask({taskId:parent.id,taskRepeatCfg}),s=>match(titles(s),[child.title,sibling]),
      sp.updateTaskRepeatCfg.type,sp.task.updateTask.type,sp.task.updateTask.type);
    await step(sp.moveSubTaskUp({id:sibling,parentId:parent.id}),s=>{
      match(s.task.entities[parent.id].subTaskIds,[sibling,child.id]);
      match(titles(s),[sibling,child.title]);
    },sp.updateTaskRepeatCfg.type);
    const cold=await pull();
    match(cold.seq,latest.seq);
    match(cold.seen,latest.seen);
    await compare(cold);
    return cold;
  }

  const [id,...ids] = unlinked;
  await step(sp.deleteTaskRepeatCfg({id}),s=>{
    match(s.taskRepeatCfg.ids,ids);
    match(s.taskRepeatCfg.entities[id],undefined);
  });
  await step(sp.deleteTaskRepeatCfgs({ids}),s=>{
    match(s.taskRepeatCfg.ids,[]);
    match(s.taskRepeatCfg.entities,{});
    for (const key of ['task','project','tag','planner']) match(s[key],initial[key]);
  });
  const base = latest.state;
  const run = `bulk_${randomUUID()}`;
  const tags=[run+'_one',run+'_two'];
  for (const id of tags) {
    if (latest.state.tag.entities[id]) throw Error('LAB_SCOPE');
    await step(sp.addTag({tag:{...sp.DEFAULT_TAG,id,title:id,created:Date.now()}}),
      s=>match(s.tag.entities[id]?.taskIds,[]));
  }
  const order=latest.state.tag.ids.toReversed();
  await step(sp.updateTagOrder({ids:order}),s=>match(s.tag.ids,order));
  const settings={sectionKey:'worklogExportSettings',data:{cols:['DATE','TIME_MS'],groupBy:'DATE',separateTasksBy:';'}};
  await step(sp.updateAdvancedConfigForTag({tagId:tags[0],...settings}),
    s=>match(s.tag.entities[tags[0]].advancedCfg.worklogExportSettings.cols,settings.data.cols));
  await step(sp.updateProjectOrder({ids:[projectId]}),s=>match(s.project.ids,[projectId]));
  await step(sp.updateProjectAdvancedCfg({projectId,...settings}),
    s=>match(s.project.entities[projectId].advancedCfg.worklogExportSettings.cols,settings.data.cols));
  if (tags.some(id=>latest.state.tag.entities[id].taskIds.length)) throw Error('LAB_SCOPE');
  await step(sp.deleteTags({ids:tags}),s=>match(s.tag,base.tag));
  const projectAfterSettings=latest.state.project;
  const tasks = [child, parent].map(({ id, title }) => ({ id, changes: { title: `${run}-${title}` } }));
  await step(sp.task.updateTasks({ tasks }), (s) => {
    for (const { id, changes } of tasks) match(s.task.entities[id].title, changes.title);
  });
  await step(sp.__updateMultipleTaskSimple({
    taskUpdates: [parent, child].map(({ id, title }) => ({ id, changes: { title } })),
    isIgnoreShortSyntax: true,
  }), (s) => match(s.task, base.task));

  const tagId = run + '_tag';
  const second = run + '_parent';
  const sub = run + '_child';
  if (base.tag.entities[tagId] || base.task.entities[second] || base.task.entities[sub])
    throw Error('LAB_SCOPE');
  await step(sp.addTag({ tag: { ...sp.DEFAULT_TAG, id: tagId, title: run } }),
    (s) => match(s.tag.entities[tagId]?.title, run));
  await step(sp.task.addTask({
    task: { ...sp.DEFAULT_TASK, id: second, projectId, title: 'Bulk parent', tagIds: [tagId] },
    workContextId: projectId, workContextType: 'PROJECT', isAddToBottom: true, isAddToBacklog: false,
    isIgnoreShortSyntax: true,
  }), (s) => match(s.tag.entities[tagId].taskIds, [second]));
  await step(sp.addSubTask({
    task: { ...sp.DEFAULT_TASK, id: sub, projectId, parentId: second, title: 'Bulk child' },
    parentId: second, isIgnoreShortSyntax: true,
  }), (s) => match(s.task.entities[second].subTaskIds, [sub]));

  const firstRule = run + '_a';
  const secondRule = run + '_b';
  const pairs = [[parent.id, firstRule], [second, secondRule]];
  for (const [taskId, id] of pairs) {
    const t = latest.state.task.entities[taskId];
    // SP #10091: a weekend-only window for a weekday rule emits just the nonempty
    // subTaskTemplates patch, not the unsupported combined template + cursor update.
    const taskRepeatCfg = {
      ...sp.DEFAULT_TASK_REPEAT_CFG, id, title: t.title, projectId, tagIds: t.tagIds,
      quickSetting: 'MONDAY_TO_FRIDAY', repeatCycle: 'WEEKLY', shouldInheritSubtasks: true,
      startDate: '2099-03-07', repeatUntilDay: '2099-03-08', isPaused: true,
      ...(id === firstRule && { resumeOnDay: '2099-03-07' }),
    };
    const subTaskTemplates = t.subTaskIds.map((key) => {
      const { title, notes, timeEstimate } = latest.state.task.entities[key];
      return { title, notes, timeEstimate };
    });
    await step(sp.addTaskRepeatCfgToTask({ taskId, taskRepeatCfg }), (s) => {
      match(s.task.entities[taskId].repeatCfgId, id);
      match(s.taskRepeatCfg.entities[id], JSON.parse(JSON.stringify({ ...taskRepeatCfg, subTaskTemplates })));
    }, sp.updateTaskRepeatCfg.type, sp.task.updateTask.type, sp.task.updateTask.type);
  }

  const before = latest.state;
  const rules = structuredClone(before.taskRepeatCfg);
  const checkRules = (s) => {
    match(s.taskRepeatCfg, rules);
    for (const key of ['task', 'project', 'tag', 'planner']) match(s[key], before[key]);
  };
  for (const [ids, changes] of [
    [[secondRule, firstRule], { isPaused: false }],
    [[secondRule], { projectId: null }],
    [[secondRule], { projectId }],
    [[firstRule, secondRule], { isPaused: true }],
  ]) {
    for (const id of ids) Object.assign(rules.entities[id], changes);
    await step(sp.updateTaskRepeatCfgs({ ids, changes }), checkRules);
  }

  // Historical creator (#11699): exclusions are recorded in arrival order, once per date.
  const later = '2099-03-08';
  const earlier = '2099-03-07';
  for (const [dateStr, expected] of [
    [later, [later]],
    [earlier, [later, earlier]],
    [later, [later, earlier]],
  ]) {
    rules.entities[firstRule].deletedInstanceDates = expected;
    await step(sp.deleteTaskRepeatCfgInstance({ repeatCfgId: firstRule, dateStr }), checkRules);
  }
  const cold = await pull();
  match(cold.seq, latest.seq);
  match(cold.seen, latest.seen);
  match(cold.state.taskRepeatCfg, rules);
  await compare(cold);
  report('SP_BULK_COLD_MATCH', cold.seq);

  for (const [taskId, taskRepeatCfgId] of pairs) {
    const linked = Object.values(latest.state.task.entities).filter((t) => t.repeatCfgId === taskRepeatCfgId);
    if (linked.length !== 1 || linked[0].id !== taskId) throw Error('LAB_SCOPE');
    await step(sp.task.deleteTaskRepeatCfg({ taskRepeatCfgId }), (s) => {
      match(s.taskRepeatCfg.entities[taskRepeatCfgId], undefined);
      match(s.task.entities[taskId].repeatCfgId, undefined);
    });
  }
  await step(sp.task.updateTask({ task: { id: second, changes: { tagIds: [] } } }),
    (s) => match(s.tag.entities[tagId].taskIds, []));
  const owned = [latest.state.task.entities[second], latest.state.task.entities[sub]];
  if (owned[0].parentId || !isDeepStrictEqual(owned[0].subTaskIds, [sub]) ||
      owned[1].parentId !== second || owned[1].subTaskIds.length ||
      owned.some((t) => t.repeatCfgId || t.tagIds.length || t.dueDay || t.dueWithTime || t.issueId))
    throw Error('LAB_SCOPE');
  await step(sp.task.deleteTasks({ taskIds: [second, sub], tasks: owned }),
    (s) => match(s.task.ids, base.task.ids));
  if (latest.state.tag.entities[tagId].taskIds.length || latest.state.taskRepeatCfg.ids.length)
    throw Error('LAB_SCOPE');
  await step(sp.deleteTag({ id: tagId }), (s) => {
    for (const key of ['taskRepeatCfg','tag','planner']) match(s[key], base[key]);
    match(s.project,projectAfterSettings);
  });
  const createdTaskIds={'temp-root':run+'_root','temp-child':run+'_child'};
  const added=Object.values(createdTaskIds);
  if (added.some(k=>latest.state.task.entities[k])) throw Error('LAB_SCOPE');
  await step(sp.task.batchUpdateForProject({
    projectId,createdTaskIds,createdTaskTimestamp:Date.now(),operations:[
      {type:'create',tempId:'temp-root',data:{title:run}},
      {type:'create',tempId:'temp-child',data:{title:run,parentId:'temp-root'}},
      {type:'update',taskId:child.id,updates:{notes:run}},
      {type:'reorder',taskIds:['temp-root',parent.id]},
    ],
  }),s=>{
    match(s.task.entities[added[0]].subTaskIds,[added[1]]);
    match(s.task.entities[added[1]].parentId,added[0]);
    match(s.task.entities[child.id].notes,run);
    match(s.project.entities[projectId].taskIds,[added[0],parent.id]);
  });
  const taskChanges={title:'Bulk edit',priority:2};
  await step(sp.task.applyShortSyntax({task:latest.state.task.entities[added[0]],taskChanges}),s=>{
    const updated=s.task.entities[added[0]];
    match([updated.title,updated.priority,updated.subTaskIds],['Bulk edit',2,[added[1]]]);
  });
  const copiedId=run+'_copy';
  const copiedRule=JSON.parse(JSON.stringify({...sp.DEFAULT_TASK_REPEAT_CFG,
    id:copiedId,projectId,title:run,isPaused:true,startDate:'2099-01-01'}));
  // project.service.ts adds CRT metadata to the import creator and links each copy separately.
  await step({...sp.upsertTaskRepeatCfg({taskRepeatCfg:copiedRule}),
    meta:{isPersistent:true,entityType:'TASK_REPEAT_CFG',entityId:copiedId,opType:'CRT'}},
    s=>match(s.taskRepeatCfg.entities[copiedId],copiedRule));
  const created=parent.created;
  await step(sp.task.updateTask({task:{id:added[0],changes:{created,repeatCfgId:copiedId}}}),s=>{
    match(s.task.entities[added[0]].created,created);
    match(s.task.entities[added[0]].repeatCfgId,copiedId);
    match(s.taskRepeatCfg.entities[copiedId],copiedRule);
  });
  await step(sp.task.deleteTaskRepeatCfg({taskRepeatCfgId:copiedId}),s=>{
    match(s.taskRepeatCfg,base.taskRepeatCfg);
    match(s.task.entities[added[0]].repeatCfgId,undefined);
  });
  // The persisted undo snapshot drops undefined properties, including cleared repeatCfgId.
  const captured=JSON.parse(JSON.stringify(added.map(k=>latest.state.task.entities[k])));
  const project=latest.state.project.entities[projectId];
  const drop=async()=>{
    const tasks=added.map(k=>latest.state.task.entities[k]);
    match(tasks[0].subTaskIds,[added[1]]);
    match(tasks[1].parentId,added[0]);
    match(tasks[1].subTaskIds,[]);
    await step(sp.task.deleteTasks({taskIds:added,tasks}),s=>match(s.project,projectAfterSettings));
  };
  await drop();
  await step(sp.task.restoreDeletedTask({
    task:{...captured[0],subTasks:[captured[1]]},
    projectContext:{projectId,taskIdsForProject:project.taskIds,taskIdsForProjectBacklog:project.backlogTaskIds},
    tagTaskIdMap:{},deletedTaskEntities:Object.fromEntries(captured.map(t=>[t.id,t])),
  }),s=>{
    match(s.project.entities[projectId],project);
    for (const t of captured) {
      const restored=s.task.entities[t.id];
      match({...restored,modified:t.modified},{...t,modified:t.modified});
    }
  });
  await drop();
  return latest;
}
