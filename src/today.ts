import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { getDbDateStrWithOffset, getStartOfNextDayDiffMs, reduce } from '../vendor/reducers.js';
import { SUPER_SYNC_MAX_ENTITY_IDS_PER_OP as maxIds } from '../vendor/supersync-http-constants';
import type { Change } from './commands';
import { requireValid, validate, type apply, type State } from './state';

const plan = '[Task Shared] planDeadlineTasksForToday';
const before = '[Task Shared] moveTaskInTodayTagList';
const move = '[WorkContextMeta] Move Task in Today';
export const todayTypes: string[] = [plan, before];

// The current drag action is shared with project lists handled by ordering.ts.
export function isToday(op: Parameters<typeof apply>[1]) {
  return todayTypes.includes(op.actionType) ||
    (op.actionType === move && op.entityType === 'TAG' && op.entityId === 'TODAY');
}

const id = z.string().min(1).max(255).refine(
  (k) => k === k.trim() && !(k in Object.prototype) && !['null', 'undefined', 'prototype'].includes(k),
);
const day = z.iso.date();
const planner = z.looseObject({ days: z.record(day, z.array(id)) });
const shapes = {
  [plan]: z.strictObject({
    taskIds: z.array(id).min(1).max(maxIds),
    today: day,
    startOfNextDayDiffMs: z.int().nonnegative().lt(86_400_000).multipleOf(60_000),
  }),
  [before]: z.strictObject({ toTaskId: id, fromTaskId: id }),
  [move]: z.strictObject({
    taskId: id, afterTaskId: id.nullable(),
    workContextType: z.literal('TAG'), workContextId: z.literal('TODAY'),
    src: z.literal('UNDONE'), target: z.literal('UNDONE'),
  }),
};

function deadlinePlan(s: State, a: z.infer<typeof shapes[typeof plan]>, order: string[]) {
  const parsed = planner.safeParse(s.planner);
  requireValid(parsed.success, 'MISSING_SLICE');
  const entities = { ...s.task.entities };
  const listed = new Set(order);
  const added: string[] = [];
  const rescheduled = new Set<string>();
  const logical = (date?: string | null, time?: number | null) => {
    if (time == null) return date;
    const value = getDbDateStrWithOffset(time, a.startOfNextDayDiffMs);
    requireValid(time > 0 && day.safeParse(value).success, 'RANGE');
    return value;
  };
  const due = (k: string) => logical(entities[k].dueDay, entities[k].dueWithTime);
  // The stable parent-first fold sees earlier insertions, not only the initial order.
  const keys = a.taskIds.toSorted(
    (x, y) => Number(!!entities[x].parentId) - Number(!!entities[y].parentId),
  );
  for (const k of keys) {
    const t = entities[k];
    if (t.isDone || logical(t.deadlineDay, t.deadlineWithTime) !== a.today) continue;
    if (t.parentId && (listed.has(t.parentId) || due(t.parentId) === a.today)) continue;
    const scheduled = due(k);
    if (scheduled && scheduled > a.today) continue;
    if (scheduled !== a.today) {
      requireValid(t.dueWithTime != null || t.remindAt == null, 'REFERENCE');
      entities[k] = {
        ...t, dueDay: a.today,
        ...(t.dueWithTime != null && { dueWithTime: undefined, remindAt: undefined }),
      };
      rescheduled.add(k);
    }
    if (!listed.has(k)) {
      added.push(k);
      listed.add(k);
    }
  }
  const { days } = parsed.data;
  for (const [date, list] of Object.entries(days))
    days[date] = list.filter((k) => !rescheduled.has(k));
  return {
    taskIds: [...added.reverse(), ...order],
    tasks: { ...s.task, entities },
    planner: parsed.data,
  };
}

function moved(order: string[], a: z.infer<(typeof shapes)[typeof before | typeof move]>) {
  const task = 'fromTaskId' in a ? a.fromTaskId : a.taskId;
  const anchor = 'toTaskId' in a ? a.toTaskId : a.afterTaskId;
  requireValid(order.includes(task) && task !== anchor, 'REFERENCE');
  const taskIds = order.filter((k) => k !== task);
  const at = anchor === null ? 0 : taskIds.indexOf(anchor);
  requireValid(at >= 0, 'REFERENCE');
  taskIds.splice(anchor !== null && 'afterTaskId' in a ? at + 1 : at, 0, task);
  return { taskIds };
}

export const applyToday: typeof apply = (s, op, payload) => {
  const { actionType: type, entityType, entityId, entityIds, opType } = op;
  requireValid(
    isToday(op) && entityType === (type === move ? 'TAG' : 'TASK') &&
      opType === (type === plan ? 'UPD' : 'MOV'),
    'UNSUPPORTED',
  );
  const parsed = z.strictObject({
    actionPayload: shapes[type as keyof typeof shapes],
    entityChanges: z.tuple([]),
  }).safeParse(payload);
  requireValid(parsed.success, 'DELTA');
  const a = parsed.data.actionPayload;
  const keys = 'taskIds' in a ? a.taskIds : 'toTaskId' in a ? [a.toTaskId, a.fromTaskId] : [a.workContextId];
  requireValid(
    new Set(keys).size === keys.length && entityId === keys[0] &&
      (entityIds === undefined ? keys.length === 1 : isDeepStrictEqual(entityIds, keys)),
    'REFERENCE',
  );
  validate(s);
  const today = s.tag.entities.TODAY;
  const active = new Set(s.task.ids);
  const exists = (k: string) => active.has(k) && s.task.entities[k]?.id === k;
  requireValid(
    today?.id === 'TODAY' && s.tag.ids.includes('TODAY') && Array.isArray(today.taskIds) &&
      new Set(today.taskIds).size === today.taskIds.length && today.taskIds.every(exists) &&
      (type === move || keys.every(exists)),
    'REFERENCE',
  );
  const { taskIds, ...updates } = 'taskIds' in a
    ? deadlinePlan(s, a, today.taskIds)
    : moved(today.taskIds, a);
  const root = { ...s, tasks: s.task, projects: s.project };
  const tag = { ...s.tag, entities: { ...s.tag.entities, TODAY: { ...today, taskIds } } };
  const meta = { entityType, entityId, entityIds, opType, isPersistent: true, isRemote: true };
  try {
    const next = reduce(root, { ...a, type, meta });
    requireValid(isDeepStrictEqual(next, { ...root, ...updates, tag }), 'REDUCER');
    return { ...s, tag: next.tag, ...('taskIds' in a && { task: next.tasks, planner: next.planner }) };
  } catch {
    throw Error('REDUCER');
  }
};

export function reorderToday(s: State, taskId: string, afterTaskId: string | null): Change {
  const actionPayload = {
    taskId, afterTaskId, workContextType: 'TAG', workContextId: 'TODAY', src: 'UNDONE', target: 'UNDONE',
  };
  requireValid(shapes[move].safeParse(actionPayload).success, 'INVALID_PARAMS');
  const change: Change = {
    actionType: move, entityType: 'TAG', entityId: 'TODAY', opType: 'MOV',
    payload: { actionPayload, entityChanges: [] },
  };
  const next = applyToday(s, change, change.payload);
  const misc = s.globalConfig?.misc;
  const offset = getStartOfNextDayDiffMs(misc?.startOfNextDayTime, misc?.startOfNextDay);
  const today = getDbDateStrWithOffset(Date.now(), offset);
  // validate() above checked the section slice. A section has its own display order.
  const sections = s.section as {
    entities: Record<string, { contextId: string; taskIds: string[] }>;
  } | undefined;
  for (const k of [taskId, afterTaskId]) {
    if (k === null) continue;
    const task = s.task.entities[k];
    const project = s.project.entities[task.projectId];
    requireValid(!/^SP-TEST-/i.test(task.title.trim()), 'FORBIDDEN');
    requireValid(
      !task.isDone && !task.parentId && !project.isArchived && !project.isDone &&
        !Object.values(sections?.entities ?? {}).some((r) => r.contextId === 'TODAY' && r.taskIds.includes(k)),
      'UNSUPPORTED',
    );
    requireValid(project.taskIds?.includes(k) || project.backlogTaskIds?.includes(k), 'REFERENCE');
    requireValid(task.dueDay === today && task.dueWithTime == null && task.remindAt == null, 'CONFLICT');
  }
  requireValid(!isDeepStrictEqual(s.tag, next.tag), 'CONFLICT');
  return change;
}
