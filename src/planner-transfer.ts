import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { getDbDateStrWithOffset, getStartOfNextDayDiffMs, reduce } from '../vendor/reducers.js';
import type { Change } from './commands';
import { requireValid, type apply, type State } from './state';

const transfer = '[Planner] Transfer Task';
const upsert = '[Planner] Upsert Planner Day';
const before = '[Planner] Move Before Task';
const id = z
  .string()
  .min(1)
  .max(255)
  .refine((k) => k === k.trim() && !(k in Object.prototype) && k !== 'prototype');
const day = z.iso.date();
const index = z.int().nonnegative();
const planner = z.looseObject({ days: z.record(day, z.array(id)) });
const card = z.looseObject({
  id,
  title: z.string(),
  projectId: id,
  tagIds: z.array(id),
  parentId: id.optional(),
  subTaskIds: z.array(id),
  dueDay: day,
  dueWithTime: z.null().optional(),
  remindAt: z.null().optional(),
});
export const plannerTransferFields = { prevDay: day, newDay: day, targetIndex: index };
const shapes = {
  [transfer]: z.strictObject({ task: card, ...plannerTransferFields, today: day }),
  [upsert]: z.strictObject({ day, taskIds: z.array(id) }),
  [before]: z.strictObject({ fromTask: card, toTaskId: id }),
};
export const plannerTransferTypes = Object.keys(shapes);

// SP indexes the stored list, not just visible cards. Never silently drop stale slots.
function checkDay(s: State, days: Record<string, string[]>, date: string, ids = days[date] ?? []) {
  const members = new Set(ids);
  requireValid(
    members.size === ids.length &&
      ids.every((k) => {
        const t = s.task.entities[k];
        return t?.id === k && t.dueDay === date && t.dueWithTime == null;
      }) &&
      s.task.ids.every((k) => s.task.entities[k]?.dueDay !== date || members.has(k)) &&
      !s.tag.entities.TODAY?.taskIds?.some((k) => members.has(k)) &&
      !Object.entries(days).some(([d, list]) => d !== date && list.some((k) => members.has(k))),
    'REFERENCE',
  );
  return ids;
}

export const applyPlannerTransfer: typeof apply = (s, op, payload) => {
  const type = op.actionType;
  requireValid(
    Object.hasOwn(shapes, type) && op.entityType === 'PLANNER' &&
      op.opType === (type === upsert ? 'UPD' : 'MOV'),
    'UNSUPPORTED',
  );
  const parsed = z.strictObject({
    actionPayload: shapes[type as keyof typeof shapes],
    entityChanges: z.tuple([]),
  }).safeParse(payload);
  requireValid(parsed.success, 'DELTA');
  const a = parsed.data.actionPayload;
  const key = 'day' in a ? a.day : 'task' in a ? a.task.id : a.fromTask.id;
  requireValid(
    op.entityId === key && (op.entityIds === undefined || isDeepStrictEqual(op.entityIds, [key])),
    'REFERENCE',
  );
  const current = planner.safeParse(s.planner);
  requireValid(current.success, 'UNSUPPORTED');
  const { days } = current.data;
  let tasks = s.task;
  if ('taskIds' in a) {
    // Upsert may establish the order for the first time, but must not discard a card.
    const wanted = new Set(a.taskIds);
    const old = days[a.day] ?? [];
    requireValid(new Set(old).size === old.length && old.every((k) => wanted.has(k)), 'REFERENCE');
    days[a.day] = checkDay(s, days, a.day, a.taskIds);
  } else {
    const copy = 'task' in a ? a.task : a.fromTask;
    const task = s.task.entities[key];
    const prevDay = copy.dueDay;
    const newDay = 'task' in a ? a.newDay : s.task.entities[a.toTaskId]?.dueDay;
    requireValid(
      newDay && s.tag.entities.TODAY?.taskIds && task?.projectId === copy.projectId &&
        s.project.entities[task.projectId] && task.parentId === copy.parentId &&
        isDeepStrictEqual(task.subTaskIds, copy.subTaskIds) &&
        task.dueDay === prevDay && task.remindAt == null,
      'REFERENCE',
    );
    if ('task' in a) {
      // The sender's logical day is part of the action; a cold replay can be years later.
      requireValid(a.prevDay === prevDay, 'REFERENCE');
      requireValid(prevDay !== newDay && prevDay > a.today && newDay > a.today, 'INVALID_PARAMS');
    }
    const source = checkDay(s, days, prevDay);
    requireValid(source.includes(key), 'REFERENCE');
    if (newDay !== prevDay) checkDay(s, days, newDay);
    days[prevDay] = source.filter((k) => k !== key);
    const target = days[newDay] ?? [];
    const at = 'task' in a ? a.targetIndex : target.indexOf(a.toTaskId);
    requireValid(at >= 0, 'REFERENCE');
    requireValid(at <= target.length, 'INVALID_PARAMS');
    if ('task' in a)
      requireValid(!copy.subTaskIds.some((k) => target.includes(k)), 'UNSUPPORTED');
    days[newDay] = target.toSpliced(at, 0, key);
    const moved = { ...task, dueDay: newDay, dueWithTime: undefined, remindAt: undefined };
    tasks = { ...s.task, entities: { ...s.task.entities, [key]: moved } };
  }
  const root = { ...s, tasks: s.task, projects: s.project };
  const next = reduce(root, { ...a, type, meta: { isRemote: true } });
  requireValid(isDeepStrictEqual(next, { ...root, tasks, planner: current.data }), 'REDUCER');
  return { ...s, task: next.tasks, planner: next.planner };
};

export function transferPlannerTask(
  s: State,
  k: string,
  prevDay: string,
  newDay: string,
  targetIndex: number,
): Change {
  requireValid(
    id.safeParse(k).success && day.safeParse(prevDay).success && day.safeParse(newDay).success &&
      index.safeParse(targetIndex).success,
    'INVALID_PARAMS',
  );
  const task = s.task.entities[k];
  requireValid(task?.id === k, 'REFERENCE');
  requireValid(!/^SP-TEST-/i.test(task.title.trim()), 'FORBIDDEN');
  const project = s.project.entities[task.projectId];
  requireValid(project?.taskIds?.includes(k) || project?.backlogTaskIds?.includes(k), 'REFERENCE');
  requireValid(
    !project.isArchived && !project.isDone && !task.isDone && !task.parentId &&
      task.subTaskIds?.length === 0 && !task.repeatCfgId && !task.issueId &&
      !task.issueProviderId && !task.issueType && !task.reminderId,
    'UNSUPPORTED',
  );
  requireValid(task.dueDay === prevDay && task.dueWithTime == null && task.remindAt == null, 'CONFLICT');
  const misc = s.globalConfig?.misc;
  const today = getDbDateStrWithOffset(
    Date.now(),
    getStartOfNextDayDiffMs(misc?.startOfNextDayTime, misc?.startOfNextDay),
  );
  const change: Change = {
    actionType: transfer,
    entityType: 'PLANNER',
    entityId: k,
    opType: 'MOV',
    payload: { actionPayload: { task, prevDay, newDay, targetIndex, today }, entityChanges: [] },
  };
  applyPlannerTransfer(s, change, change.payload);
  return change;
}
