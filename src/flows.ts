import { z } from 'zod';
import { commands, execute, logicalDay } from './commands';
import type { connect, Cursor } from './client';
import { apply, requireValid, snapshot, validate } from './state';
import { dueAfterWait, occurrence } from './recurrence';
import { requireTimerTarget } from './worklog';
import { AppliedRefresh } from './receipt';
import { confirmationId } from './confirmation';
import { tree } from './hierarchy';
import type { BatchStep, Batch } from './outbox';

type Connection = ReturnType<typeof connect>;

export async function runCommand(pull:Connection,base:Cursor,name:keyof typeof commands,
  input:Record<string,unknown>,allowDelete:boolean) {
  const result=await execute(pull,base,name,input,allowDelete);
  if (name!=='complete_task' || 'error' in result) return result;
  const {next,data}=result;
  try {
    const due=dueAfterWait(next.state,String(input.id),logicalDay(next.state).today);
    if (!due) return result;
    const generated=await runFlow(pull,next,'generate_occurrence',{...due,expectedSeq:next.seq},allowDelete);
    return {next:generated.next,data:{...data,occurrence:generated.data},
      ...('error' in generated && {error:generated.error})};
  } catch (error) {
    if (error instanceof AppliedRefresh) throw error;
    return {next,data:{...data,status:'partial'},error};
  }
}
const text = z.string().trim().min(1).max(500);
const id = z.string().min(1).max(255);
const expectedSeq = z.int().positive();
const item = z.strictObject({ id, title: text });
const create = z.strictObject({ projectId: id, title: text });
const single = z.strictObject({ id });
const generate = z.strictObject({id, date: z.iso.date(), expectedSeq, dryRun: z.boolean().default(false)});
function flow(description: string, schema: z.ZodObject, destructive = false, readOnly = false) {
  return {
    description,
    inputSchema: z.toJSONSchema(schema, { io: 'input' }),
    schema,
    destructive,
    readOnly,
  };
}
const copy = z.strictObject({ sourceId: id, projectId: id, title: text.optional(),
  includeSubtasks: z.boolean().optional(), copyTags: z.boolean().optional() });
const update = z.union([
  commands.update_task.schema.omit({ expectedSeq: true }).refine(v => Object.keys(v).length > 1),
  single.extend({ targetProjectId: id }),
  single.extend({ addTagId: id }),
  single.extend({ removeTagId: id }),
  single.extend({ date: z.iso.date() }),
]);
const batches = {
  batch_create_tasks: ['create_task', z.union([create, copy])],
  batch_update_tasks: ['update_task', update],
  batch_complete_tasks: ['complete_task', single],
  batch_delete_tasks: ['delete_task', item],
} as const;
function batch(name: keyof typeof batches, description: string) {
  return flow(
    description,
    z.strictObject({
      expectedSeq,
      items: z.array(batches[name][1]).min(1).max(20),
      ...(name !== 'batch_delete_tasks' && {batchId:z.uuid().optional().describe(
        'Use a fresh UUID per batch, required for copying. Reuse it with unchanged items and current expectedSeq to resume on this device.')}),
      ...(name === 'batch_complete_tasks' && { includeSubtasks: z.boolean().optional(), reopen: z.boolean().optional() }),
      ...(name === 'batch_delete_tasks' && { confirmationId }),
      dryRun: z.boolean().default(false),
    }),
    name === 'batch_delete_tasks',
  );
}
export const flows = {
  generate_occurrence: flow(
    'Generate the next date. After-completion rules require SP completion and its updated rule, with no open predecessor. Resumable, non-atomic.',
    generate,
  ),
  start_timer: flow(
    'Start a local persisted leaf timer on this device.',
    z.strictObject({ id, expectedSeq }),
  ),
  get_active_timer: flow(
    'Read this device timer, not the SP UI timer.',
    z.strictObject({}),
    false,
    true,
  ),
  stop_timer: flow(
    'Post up to 24h elapsed to the start date. Optional explicit end in Unix ms requires destructive permission.',
    z.strictObject({ sessionId: z.uuid(), expectedSeq, endedAt: z.int().positive().optional() }),
  ),
  cancel_timer: flow(
    'Discard a local timer without logging time.',
    z.strictObject({ sessionId: z.uuid(), expectedSeq }),
    true,
  ),
  batch_create_tasks: batch(
    'batch_create_tasks',
    'Create tasks or copy sourceId into projectId, optionally with subtasks and regular tags. Up to 20 writes including child edits and tags. Non-atomic.',
  ),
  batch_update_tasks: batch(
    'batch_update_tasks',
    'Edit fields on leaves, move trees, add or remove a tag, or plan a future date. One operation per distinct task, up to 20. Non-atomic.',
  ),
  batch_complete_tasks: batch(
    'batch_complete_tasks',
    'Complete or reopen tasks. Set includeSubtasks for whole trees. Up to 20 status changes. Non-atomic.',
  ),
  batch_delete_tasks: batch(
    'batch_delete_tasks',
    'Delete up to 20 isolated tasks with exact titles. Non-atomic. Requires SP_EXCLUSIVE_WRITER except for dryRun.',
  ),
  duplicate_task: flow(
    'Copy a standalone task into the same project, without time logs, links or attachments.',
    z.strictObject({ id, title: text.optional(), expectedSeq }),
  ),
  prepare_task: flow(
    'Queue a new task locally for later sync_push; no remote write.',
    create.extend({ expectedSeq }),
  ),
  rebase_prepared_task: flow(
    'Revalidate an unsent create against a newer cursor. Keeps its IDs and does not upload.',
    z.strictObject({ expectedSeq, operationId: z.uuid() }),
  ),
  cancel_prepared_task: flow(
    'Discard only the never-sent local task creation identified by operationId. No remote change.',
    z.strictObject({ expectedSeq, operationId: z.uuid() }),
    true,
  ),
  get_pending_operations: flow(
    'Local unconfirmed head of this device, without content.',
    z.strictObject({}),
    false,
    true,
  ),
  get_sync_conflicts: flow(
    'Report unresolved local queue conflicts against the current cursor.',
    z.strictObject({}),
    false,
    true,
  ),
  sync_push: flow(
    'Reconcile or resend the exact encrypted pending operation by ID.',
    z.strictObject({ operationId: z.uuid() }),
  ),
  sync_now: flow(
    'Pull and validate. To retry a pending operation, provide its ID.',
    z.strictObject({ operationId: z.uuid().optional() }),
  ),
};
export async function runFlow(
  pull: Connection,
  base: Cursor,
  name: keyof typeof flows,
  input: unknown,
  allowDelete: boolean,
) {
  const spec = flows[name];
  requireValid(pull.allowsTool(name), 'FORBIDDEN');
  requireValid(!spec.destructive || allowDelete, 'FORBIDDEN');
  const parsed = spec.schema.safeParse(input);
  requireValid(parsed.success, 'INVALID_PARAMS');
  const args = parsed.data;
  const pending = await pull.pending();
  if (
    name === 'get_active_timer' ||
    name === 'start_timer' ||
    name === 'stop_timer' ||
    name === 'cancel_timer'
  ) {
    requireValid(pull.timer && pull.start && pull.cancel, 'FORBIDDEN');
    const saved = await pull.timer();
    const root = base.seen.values().next().value!;
    const detached=saved && !pull.timerMatches(base,saved.value);
    const now = Date.now();
    if (name === 'get_active_timer') {
      const { id, sessionId, startedAt, date } = saved?.value ?? {};
      return { next: base, data: { timer: saved ? { id, sessionId, startedAt, date, ...(detached && {detached:true}) } : null } };
    }
    requireValid(!pending, 'PENDING');
    requireValid(base.seq === args.expectedSeq, 'CONFLICT');
    if (name === 'start_timer') {
      requireValid(!saved, 'CONFLICT');
      const id = String(args.id),
        date = logicalDay(base.state, now).today;
      commands.add_time_spent.prepare(base.state, { id, date, duration: 1, expectedSeq: base.seq });
      const timer = { id, sessionId: crypto.randomUUID(), date, startedAt: now };
      await pull.start({ ...timer, root },base);
      return { next: base, data: timer };
    }
    requireValid(saved && saved.value.sessionId === args.sessionId, 'NOT_FOUND');
    const { id, date, startedAt, sessionId } = saved.value;
    if (name === 'cancel_timer') {
      pull.cancel(saved.sealed);
      return { next: base, data: { id, sessionId, status: 'cancelled' } };
    }
    requireValid(!detached,'OUTBOX');
    requireValid(allowDelete || args.endedAt===undefined,'FORBIDDEN');
    const end = Number(args.endedAt ?? now),
      duration = end - startedAt;
    requireValid(end <= now && duration > 0 && duration <= 86400000, 'RANGE');
    const change = commands.add_time_spent.prepare(base.state, {
      id,
      date,
      duration,
      expectedSeq: base.seq,
    });
    const expected = apply(structuredClone(base.state), change, change.payload);
    validate(expected);
    const prepared = await pull.prepare(
      base,
      change,
      { name, input: args },
      expected,
      saved.sealed,
    );
    const result = await prepared.submit();
    const task = result.next.state.task.entities[id];
    requireValid(
      task?.timeSpentOnDay?.[date] === expected.task.entities[id].timeSpentOnDay?.[date] &&
        task.timeSpent === expected.task.entities[id].timeSpent,
      'UNCONFIRMED',
    );
    await result.confirm();
    return {
      next: result.next,
      data: { id, sessionId, duration, date, operationId: result.id, status: 'confirmed' },
    };
  }
  if (
    name === 'get_pending_operations' ||
    name === 'get_sync_conflicts' ||
    (name === 'sync_now' && !args.operationId)
  ) {
    const status =
      pending &&
      (base.seen.has(pending.id) ? 'observed' : base.seq === pending.seq ? 'pending' : 'conflict');
    const items =
      pending && (name !== 'get_sync_conflicts' || status === 'conflict')
        ? [
            {
              command: pending.name,
              operationId: pending.id,
              expectedSeq: pending.seq,
              status,
              prepared: pending.prepared,
            },
          ]
        : [];
    return { next: base, data: { items, total: items.length } };
  }
  if (name === 'sync_push' || name === 'sync_now') {
    requireValid(pending && pending.id === args.operationId, 'NOT_FOUND');
    const r = await pending.resume(base);
    await r.confirm();
    return { next: r.next, data: { operationId: r.id, id: pending.entityId, status: 'confirmed' } };
  }
  if (name === 'rebase_prepared_task' || name === 'cancel_prepared_task') {
    requireValid(pending && pending.id === args.operationId, 'NOT_FOUND');
    requireValid(base.seq === args.expectedSeq, 'CONFLICT');
    if (name === 'cancel_prepared_task') {
      pending.cancelTask(base);
      return { next: base, data: { operationId: pending.id, id: pending.entityId, status: 'cancelled' } };
    }
    await pending.rebaseTask(base);
    return {
      next: base,
      data: { operationId: pending.id, id: pending.entityId, status: 'queued' },
    };
  }
  requireValid(!pending || (args.batchId && pending.batch?.id===args.batchId && !args.dryRun), 'PENDING');
  requireValid(base.seq === args.expectedSeq, 'CONFLICT');
  if (name === 'generate_occurrence') {
    const {id, date, dryRun} = generate.parse(args);
    const plan = occurrence(base.state, id, date, logicalDay(base.state).today);
    const timer = await pull.timer?.();
    let simulated = structuredClone(base.state);
    const steps = plan.changes.map(change => {
      simulated = apply(simulated, change, change.payload);
      validate(simulated);
      requireValid(snapshot.safeParse(simulated).success, 'SNAPSHOT');
      if (timer) requireTimerTarget(simulated, timer.value.id);
      return {change, expected: simulated};
    });
    // occurrence() already verified the identity and effective cursor of a legacy no-op.
    requireValid(!steps.length || simulated.taskRepeatCfg?.entities[id]?.lastTaskCreationDay === date, 'REDUCER');
    const data = {id: plan.taskId, date, ruleId: id, count: steps.length, operationIds: [] as string[],
      createdTaskIds: steps.filter(({change:c})=>c.entityType==='TASK' && c.opType==='CRT').map(({change:c})=>c.entityId)};
    if (dryRun) return {next:base, data: {...data, status:'preview'}};
    let next = base;
    for (const {change, expected} of steps) {
      try {
        const current = await pull(next);
        requireValid(current.seq === next.seq, 'CONFLICT');
        const r = await pull.send(current, change, {name,input: {...args, expectedSeq: current.seq}}, expected);
        await r.confirm();
        data.operationIds.push(r.id);
        next = r.next;
      } catch (error) {
        if (error instanceof AppliedRefresh) {
          data.operationIds.push(error.operationId);
          next=error.next;
        }
        if (!data.operationIds.length) throw error;
        const confirmed=steps.slice(0,data.operationIds.length);
        return { next, data: {...data, status:confirmed.length===steps.length?'confirmed':'partial',
          createdTaskIds:confirmed.filter(({change:c})=>c.entityType==='TASK' && c.opType==='CRT').map(({change:c})=>c.entityId)}, error };
      }
    }
    return {next, data: {...data, status: 'confirmed'}};
  }
  if (name === 'prepare_task') {
    const change = commands.create_task.prepare(base.state, args);
    const expected = apply(structuredClone(base.state), change, change.payload);
    validate(expected);
    const prepared = await pull.prepare(
      base,
      change,
      { name: 'create_task', input: args },
      expected,
      undefined,
      true,
    );
    return {
      next: base,
      data: { operationId: prepared.id, id: change.entityId, status: 'queued' },
    };
  }
  if (name === 'duplicate_task') {
    const source = base.state.task.entities[String(args.id)];
    requireValid(
      source && !source.parentId && !source.subTaskIds?.length && !/^SP-TEST-/i.test(source.title),
      'UNSUPPORTED',
    );
    return execute(
      pull,
      base,
      'create_task',
      {
        title: args.title ?? source.title,
        notes: source.notes ?? '',
        timeEstimate: source.timeEstimate ?? 0,
        projectId: source.projectId,
        expectedSeq: base.seq,
      },
      allowDelete,
    );
  }
  const {batchId, expectedSeq:_seq, dryRun, ...params} = args;
  const request = JSON.stringify([name,params]);
  const root = base.seen.values().next().value!;
  const saved = batchId ? (await pull.loadBatch?.(String(batchId)))?.value : undefined;
  requireValid(!saved || (saved.request===request && saved.root===root),'CONFLICT');
  const results: Batch['results'] = saved?.results ?? [];
  const {steps,ids} = saved ? {steps:saved.steps,ids:[]} : await planBatch(pull,base,name,args);
  for (const step of steps) requireValid(pull.allowsTool(step.action),'FORBIDDEN');
  const start = saved?.seq ?? base.seq;
  if (pending) requireValid(saved && pending.batch?.index===results.length &&
    pending.seq===start+results.length,'CONFLICT');
  if (results.length<steps.length) requireValid(base.seq===start+results.length ||
    (pending && base.seen.has(pending.id) && base.seq===start+results.length+1),'CONFLICT');
  if (dryRun) {
    requireValid(!saved,'CONFLICT');
    return { next: base, data: { status: 'preview', count: steps.length, ids: [...ids] } };
  }
  if (batchId && !saved) {
    requireValid(pull.startBatch,'FORBIDDEN');
    await pull.startBatch(String(batchId),{root,request,steps,seq:start,results});
  }
  function details(failedIndex:number|null = null) {
    if (!batchId) return {};
    return {batchId,steps:steps.map(({itemIndex,action},i)=>({itemIndex,action,
      status:i<results.length?'confirmed':i===failedIndex?'unconfirmed':'unattempted'}))};
  }
  let next = base;
  for (let i=results.length;i<steps.length;i++) {
    const step = steps[i];
    try {
      const current = await pull(next);
      requireValid(current.seq === next.seq, 'CONFLICT');
      const r = await execute(pull,current,step.action,
        resolve(step,results.map(r=>r.id),start+i),allowDelete,
        batchId ? {id:String(batchId),index:i} : undefined);
      requireValid(r.data.operationId && r.data.id && r.data.status==='confirmed','UNCONFIRMED');
      results.push({id:r.data.id,operationId:r.data.operationId,status:'confirmed'});
      next = r.next;
    } catch (error) {
      if (error instanceof AppliedRefresh) {
        results.push({...error.data,status:'confirmed'});
        const unattempted=steps.length-results.length;
        return {next:error.next,data:{status:unattempted?'partial':'confirmed',results,failedIndex:null,unattempted,...details()},error};
      }
      if (!results.length && !batchId) throw error;
      return {next,data:{status:'partial',results,failedIndex:i,unattempted:steps.length-i-1,...details(i)},error};
    }
  }
  return { next, data: { status: 'confirmed', results,...details() } };
}

function resolve(step: BatchStep, created: string[], expectedSeq: number) {
  return { ...step.input, expectedSeq,
    ...(step.parent !== undefined && {parentId: created[step.parent]}),
    ...(step.task !== undefined && {id: created[step.task]}) };
}

async function planBatch(pull:Connection,base:Cursor,name:keyof typeof batches,args:Record<string,unknown>) {
  const items = args.items as Record<string, unknown>[];
  const ids = new Set<string>();
  const timer = await pull.timer?.();
  let state = structuredClone(base.state);
  const steps: BatchStep[] = [];
  let itemIndex = 0;
  // Only step indices survive preflight: execute allocates fresh IDs for real creates.
  const simulated: string[] = [];
  function add(input: Omit<BatchStep,'itemIndex'>) {
    const step = {...input,itemIndex};
    requireValid(steps.length < 20, 'RESULT_LIMIT');
    requireValid(pull.allowsTool(step.action), 'FORBIDDEN');
    const op = commands[step.action].prepare(state, resolve(step, simulated, base.seq));
    if (op.entityType === 'TASK')
      requireValid(!/^SP-TEST-/i.test(state.task.entities[op.entityId]?.title.trim() ?? ''), 'FORBIDDEN');
    state = apply(state, op, op.payload);
    validate(state);
    requireValid(snapshot.safeParse(state).success, 'SNAPSHOT');
    if (timer) requireTimerTarget(state, timer.value.id);
    simulated.push(op.entityId);
    return steps.push(step) - 1;
  }
  function distinct(id: string) {
    requireValid(!ids.has(id), 'INVALID_PARAMS');
    ids.add(id);
  }
  for (;itemIndex<items.length;itemIndex++) {
    const item = items[itemIndex];
    if (name === 'batch_create_tasks') {
      if (!item.sourceId) {
        add({action:'create_task', input:item});
        continue;
      }
      const source = tree(base.state, String(item.sourceId));
      if (item.includeSubtasks) requireValid(pull.allowsTool('create_subtask'), 'FORBIDDEN');
      if (item.copyTags) requireValid(pull.allowsTool('add_tag_to_task'), 'FORBIDDEN');
      const children = item.includeSubtasks ? source.subTasks : [];
      const root = add({action:'create_task', input:{projectId:item.projectId,
        title:item.title ?? source.title, notes:source.notes ?? '',
        timeEstimate:source.subTasks.length ? 0 : source.timeEstimate ?? 0}});
      function tags(task: number, tagIds: string[]) {
        if (item.copyTags) for (const tagId of tagIds)
          add({action:'add_tag_to_task', task, input:{tagId}});
      }
      tags(root, source.tagIds);
      for (const child of children) {
        const task = add({action:'create_subtask', parent:root, input:{title:child.title}});
        if (child.notes || child.timeEstimate)
          add({action:'update_task', task, input:{notes:child.notes ?? '', timeEstimate:child.timeEstimate ?? 0}});
        tags(task, child.tagIds);
      }
      continue;
    }
    const id = String(item.id);
    distinct(id);
    const task = state.task.entities[id];
    requireValid(!task?.repeatCfgId, 'UNSUPPORTED');
    if (name === 'batch_complete_tasks' && args.includeSubtasks) {
      const root = tree(state, id);
      const before = steps.length;
      for (const child of root.subTasks) distinct(child.id);
      for (const t of args.reopen ? [root,...root.subTasks] : [...root.subTasks,root])
        if (Boolean(t.isDone) === Boolean(args.reopen))
          add({action:args.reopen ? 'reopen_task' : 'complete_task', input:{id:t.id}});
      requireValid(steps.length > before, 'CONFLICT');
    } else if (item.targetProjectId) {
      add({action:'move_task', input:item});
    } else if (item.addTagId || item.removeTagId) {
      add({action:item.addTagId ? 'add_tag_to_task' : 'remove_tag_from_task',
        input:{id, tagId:item.addTagId ?? item.removeTagId}});
    } else if (item.date) {
      add({action:'plan_for_day', input:item});
    } else {
      requireValid(!task?.subTaskIds?.length, 'UNSUPPORTED');
      add({action:args.reopen ? 'reopen_task' : batches[name][0], input:item});
    }
  }
  if (items.some(item=>item.sourceId)) requireValid(args.batchId,'INVALID_PARAMS');
  return {steps,ids};
}
