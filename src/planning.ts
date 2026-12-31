import { z } from 'zod';
import { reduce, getDbDateStrWithOffset, getStartOfNextDayDiffMs } from '../vendor/reducers.js';
import type { Change } from './commands';
import { requireValid, type apply, type State } from './state';

const plan = '[Planner] Plan Task for Day';
const dismiss = '[Task Shared] dismissReminderOnly';
const add = '[Project] Auto Move Task from regular to backlog';
const remove = '[Project] Auto Move Task from backlog to regular';
const move = '[Planner] Move In List';
const id = z
  .string()
  .min(1)
  .refine((k) => !(k in Object.prototype) && k !== 'prototype');
const day = z.iso.date();
const index = z.int().nonnegative();
const transfer = z.strictObject({ taskId: id, projectId: id });
const shapes = {
  [plan]: z.strictObject({
    task: z.looseObject({ id, projectId: id, subTaskIds: z.array(id) }),
    day,
    isAddToTop: z.boolean().optional(),
    isShowSnack: z.boolean().optional(),
    isIndirectDateChange: z.boolean().optional(),
  }),
  [dismiss]: z.strictObject({ id, isSkipSnack: z.boolean().optional() }),
  [add]: transfer,
  [remove]: transfer.extend({ isMoveToTop: z.boolean() }),
  [move]: z.strictObject({ targetDay: day, fromIndex: index, toIndex: index }),
};
export const planningTypes = Object.keys(shapes);
function metadata(actionType: string) {
  return {
    actionType,
    entityType: actionType === plan || actionType === move ? 'PLANNER' : 'TASK',
    opType:
      actionType === add || actionType === remove || actionType === move
        ? ('MOV' as const)
        : ('UPD' as const),
  };
}
function change(
  type: string,
  entityId: string,
  actionPayload: object,
): Omit<Change, 'opType'> & { opType: 'UPD' | 'MOV' } {
  return { ...metadata(type), entityId, payload: { actionPayload, entityChanges: [] } };
}
function open(s: State, k: string) {
  const t = s.task.entities[k];
  requireValid(t?.id === k && s.project.entities[t.projectId], 'REFERENCE');
  requireValid(
    !t.isDone &&
      !t.parentId &&
      !t.subTaskIds?.length &&
      !t.repeatCfgId &&
      !t.issueId &&
      !s.project.entities[t.projectId].isArchived,
    'UNSUPPORTED',
  );
  requireValid(!/^SP-TEST-/i.test(t.title.trim()), 'FORBIDDEN');
  return t;
}
function today(s: State) {
  const misc = s.globalConfig?.misc;
  return getDbDateStrWithOffset(
    Date.now(),
    getStartOfNextDayDiffMs(misc?.startOfNextDayTime, misc?.startOfNextDay),
  );
}
export function planForDay(s: State, k: string, date: string, isAddToTop = false) {
  const task = open(s, k);
  requireValid(day.safeParse(date).success && date > today(s), 'INVALID_PARAMS');
  requireValid(
    task.subTaskIds && task.dueWithTime == null && task.remindAt == null && task.dueDay !== date,
    'CONFLICT',
  );
  return change(plan, k, { task, day: date, isAddToTop });
}
export function setReminder(s: State, k: string, remindAt: number): Change {
  const task = open(s, k);
  requireValid(task.dueWithTime && task.remindAt !== remindAt, 'CONFLICT');
  requireValid(
    Number.isSafeInteger(remindAt) && remindAt > Date.now() && remindAt <= task.dueWithTime,
    'INVALID_PARAMS',
  );
  return {
    actionType: '[Task Shared] reScheduleTaskWithTime',
    entityId: k,
    entityType: 'TASK',
    opType: 'UPD',
    payload: {
      actionPayload: { task, dueWithTime: task.dueWithTime, remindAt, isMoveToBacklog: false },
      entityChanges: [],
    },
  };
}
export function removeReminder(s: State, k: string) {
  const task = open(s, k);
  requireValid(task.dueWithTime && task.remindAt, 'CONFLICT');
  return change(dismiss, k, { id: k });
}
function checkTransfer(s: State, k: string, projectId: string, adding: boolean) {
  const t = s.task.entities[k],
    p = s.project.entities[projectId];
  requireValid(
    t?.projectId === projectId && !t.parentId && p?.taskIds && p.backlogTaskIds,
    'REFERENCE',
  );
  requireValid(
    (!adding || p.isEnableBacklog === true) &&
      p.taskIds.includes(k) === adding &&
      p.backlogTaskIds.includes(k) !== adding,
    'CONFLICT',
  );
}
export function setBacklog(s: State, k: string, adding: boolean) {
  const { projectId } = open(s, k);
  requireValid(s.task.currentTaskId !== k, 'CONFLICT');
  checkTransfer(s, k, projectId, adding);
  return change(adding ? add : remove, k, {
    taskId: k,
    projectId,
    ...(adding ? {} : { isMoveToTop: false }),
  });
}
function checkMove(s: State, date: string, from: number, to: number) {
  const days = z.looseObject({ days: z.record(day, z.array(id)) }).safeParse(s.planner);
  requireValid(days.success, 'UNSUPPORTED');
  const list = days.data.days[date];
  requireValid(
    list &&
      new Set(list).size === list.length &&
      list.every((k) => s.task.entities[k]?.dueDay === date),
    'REFERENCE',
  );
  requireValid(
    index.safeParse(from).success &&
      index.safeParse(to).success &&
      from !== to &&
      from < list.length &&
      to < list.length,
    'INVALID_PARAMS',
  );
  return list;
}
export function reorderPlanner(s: State, targetDay: string, fromIndex: number, toIndex: number) {
  requireValid(day.safeParse(targetDay).success && targetDay > today(s), 'INVALID_PARAMS');
  const list = checkMove(s, targetDay, fromIndex, toIndex);
  open(s, list[fromIndex]);
  return change(move, targetDay, { targetDay, fromIndex, toIndex });
}
export function applyPlanning(s: State, op: Parameters<typeof apply>[1], payload: unknown): State {
  const type = op.actionType;
  const meta = metadata(type);
  requireValid(
    Object.hasOwn(shapes, type) && op.entityType === meta.entityType && op.opType === meta.opType,
    'UNSUPPORTED',
  );
  const result = z
    .strictObject({
      actionPayload: shapes[type as keyof typeof shapes],
      entityChanges: z.tuple([]),
    })
    .safeParse(payload);
  requireValid(result.success, 'DELTA');
  const a = result.data.actionPayload;
  const key = 'task' in a ? a.task.id : 'taskId' in a ? a.taskId : 'id' in a ? a.id : a.targetDay;
  requireValid(
    key === op.entityId &&
      (!op.entityIds || (op.entityIds.length === 1 && op.entityIds[0] === key)),
    'REFERENCE',
  );
  let movedId: string | undefined;
  if ('targetDay' in a) movedId = checkMove(s, key, a.fromIndex, a.toIndex)[a.fromIndex];
  else if ('taskId' in a) checkTransfer(s, key, a.projectId, type === add);
  else if ('task' in a) {
    const t = s.task.entities[key];
    requireValid(
      t?.projectId === a.task.projectId &&
        JSON.stringify(t.subTaskIds ?? []) === JSON.stringify(a.task.subTaskIds),
      'REFERENCE',
    );
    requireValid(s.planner && s.tag.entities.TODAY?.taskIds, 'REFERENCE');
  } else requireValid(s.task.entities[key], 'REFERENCE');
  const todayStr = today(s);
  const next = reduce(
    { ...s, tasks: s.task, projects: s.project, appState: { todayStr } },
    { ...a, type },
  );
  if ('targetDay' in a) requireValid(next.planner.days[key][a.toIndex] === movedId, 'REDUCER');
  else if ('taskId' in a)
    requireValid(
      next.projects.entities[a.projectId][type === add ? 'backlogTaskIds' : 'taskIds'].includes(
        key,
      ),
      'REDUCER',
    );
  else if ('task' in a)
    requireValid(
      next.tasks.entities[key].dueDay === a.day &&
        (a.day === todayStr ? next.tag.entities.TODAY.taskIds : next.planner.days[a.day])?.includes(
          key,
        ),
      'REDUCER',
    );
  else requireValid(next.tasks.entities[key].remindAt == null, 'REDUCER');
  return { ...s, task: next.tasks, project: next.projects, tag: next.tag, planner: next.planner };
}
