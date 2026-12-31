import { z } from 'zod';
import { commands, execute, logicalDay } from './commands';
import type { connect, Cursor } from './client';
import { apply, requireValid, snapshot, validate } from './state';
import { dueAfterWait, occurrence } from './recurrence';
import { requireTimerTarget } from './worklog';
import { AppliedRefresh } from './receipt';
import { confirmationId } from './confirmation';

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
const batches = {
  batch_create_tasks: ['create_task', create],
  batch_update_tasks: ['update_task', item],
  batch_complete_tasks: ['complete_task', single],
  batch_delete_tasks: ['delete_task', item],
} as const;
function batch(name: keyof typeof batches, description: string) {
  return flow(
    description,
    z.strictObject({
      expectedSeq,
      items: z.array(batches[name][1]).min(1).max(20),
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
    'Create up to 20 project tasks in order. Non-atomic.',
  ),
  batch_update_tasks: batch(
    'batch_update_tasks',
    'Rename up to 20 distinct leaf tasks. Non-atomic.',
  ),
  batch_complete_tasks: batch(
    'batch_complete_tasks',
    'Complete up to 20 distinct open leaf tasks. Non-atomic.',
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
  requireValid(!pending, 'PENDING');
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
  const [action] = batches[name];
  const items = args.items as Record<string, unknown>[];
  const ids = new Set();
  const timer = await pull.timer?.();
  let state = structuredClone(base.state);
  for (const item of items) {
    if (item.id) {
      requireValid(!ids.has(item.id), 'INVALID_PARAMS');
      requireValid(!state.task.entities[String(item.id)]?.subTaskIds?.length &&
        !state.task.entities[String(item.id)]?.repeatCfgId, 'UNSUPPORTED');
      ids.add(item.id);
    }
    const op = commands[action].prepare(state, { ...item, expectedSeq: base.seq });
    state = apply(state, op, op.payload);
    validate(state);
    if (timer) requireTimerTarget(state, timer.value.id);
  }
  if (args.dryRun)
    return { next: base, data: { status: 'preview', count: items.length, ids: [...ids] } };
  let next = base;
  const results = [];
  for (const item of items) {
    try {
      const current = await pull(next);
      requireValid(current.seq === next.seq, 'CONFLICT');
      const r = await execute(
        pull,
        current,
        action,
        { ...item, expectedSeq: next.seq },
        allowDelete,
      );
      results.push(r.data);
      next = r.next;
    } catch (error) {
      if (error instanceof AppliedRefresh) {
        results.push(error.data);
        const unattempted=items.length-results.length;
        return {next:error.next,data:{status:unattempted?'partial':'confirmed',results,failedIndex:null,unattempted},error};
      }
      if (!results.length) throw error;
      return {
        next,
        data: {
          status: 'partial',
          results,
          failedIndex: results.length,
          unattempted: items.length - results.length - 1,
        },
        error,
      };
    }
  }
  return { next, data: { status: 'confirmed', results } };
}
