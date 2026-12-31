import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  getDbDateStrWithOffset,
  getRepeatInstanceDay,
  getStartOfNextDayDiffMs,
  reduce,
} from '../vendor/reducers.js';
import { requireValid, validate, type apply, type State } from './state';

const children = {
  '[Task] Move up': 'up',
  '[Task] Move down': 'down',
  '[Task] Move to top': 'top',
  '[Task] Move to bottom': 'bottom',
} as const;
const moves = {
  ...children,
  '[WorkContextMeta] Move Task Up in Today': 'up',
  '[WorkContextMeta] Move Task Down in Today': 'down',
  '[WorkContextMeta] Move Task To Top in Today': 'top',
  '[WorkContextMeta] Move Task To Bottom in Today': 'bottom',
} as const;
export const keyboardOrderTypes = Object.keys(moves);
type Direction = (typeof moves)[keyof typeof moves];
type Meta = Parameters<typeof apply>[1];
const updateRule = '[TaskRepeatCfg] Update TaskRepeatCfg';
const id = z
  .string()
  .min(1)
  .max(255)
  .refine((k) => k === k.trim() && !(k in Object.prototype) && k !== 'prototype');
const ms = z.int().nonnegative();
const date = z.iso.date();
const child = z.strictObject({
  actionPayload: z.strictObject({ id, parentId: id }),
  entityChanges: z.tuple([]),
});
const context = z.strictObject({
  actionPayload: z.strictObject({
    taskId: id,
    workContextId: id,
    workContextType: z.enum(['PROJECT', 'TAG']),
    doneTaskIds: z.array(id),
  }),
  entityChanges: z.tuple([]),
});
const templates = z.strictObject({
  actionPayload: z.strictObject({
    taskRepeatCfg: z.strictObject({
      id,
      changes: z.strictObject({
        subTaskTemplates: z.array(
          z.strictObject({ title: z.string().min(1), notes: z.string().optional(), timeEstimate: ms.optional() }),
        ).min(1),
      }),
    }),
    isAskToUpdateAllTaskInstances: z.literal(false),
  }),
  entityChanges: z.tuple([]),
});

// Other Update TaskRepeatCfg payloads belong to the existing secondary handler.
export function isKeyboardOrder(type: string, payload: unknown) {
  return keyboardOrderTypes.includes(type) ||
    (type === updateRule && templates.safeParse(payload).success);
}

function checkEntity(op: Meta, type: string, key: string) {
  requireValid(op.entityType === type, 'UNSUPPORTED');
  requireValid(
    op.entityId === key && (op.entityIds === undefined || isDeepStrictEqual(op.entityIds, [key])),
    'REFERENCE',
  );
}

function moved(list: string[], taskId: string, direction: Direction, shown?: Set<string>) {
  const from = list.indexOf(taskId);
  requireValid(from !== -1 && new Set(list).size === list.length, 'REFERENCE');
  let to = direction === 'top' ? 0 : list.length - 1;
  // The left scan can land on hidden row zero; the right scan stops without moving.
  if (direction === 'up')
    to = Math.max(0, list.findLastIndex((k, i) => i < from && (!shown || shown.has(k))));
  if (direction === 'down') {
    to = list.findIndex((k, i) => i > from && (!shown || shown.has(k)));
    if (to === -1) to = from;
  }
  const result = list.slice();
  result.splice(from, 1);
  result.splice(to, 0, taskId);
  return result;
}

function logicalDay(s: State, timestamp: number) {
  requireValid(ms.safeParse(timestamp).success, 'REFERENCE');
  const misc = s.globalConfig?.misc;
  const diff = getStartOfNextDayDiffMs(misc?.startOfNextDayTime, misc?.startOfNextDay);
  const day = getDbDateStrWithOffset(timestamp, diff);
  requireValid(date.safeParse(day).success, 'REFERENCE');
  return day;
}

function visibleRows(
  s: State,
  a: z.infer<typeof context>['actionPayload'],
  list: string[],
  direction: Direction,
  timestamp?: number,
) {
  const { taskId, doneTaskIds, workContextId } = a;
  const tasks = s.task.entities;
  requireValid(list.includes(taskId) && list.every((k) => tasks[k]?.id === k), 'REFERENCE');
  const today = a.workContextType === 'TAG' && workContextId === 'TODAY';
  const due = (k: string) => {
    const t = tasks[k];
    return t.dueWithTime == null ? t.dueDay : logicalDay(s, t.dueWithTime);
  };
  const day = today && (timestamp === undefined ? due(taskId) : logicalDay(s, timestamp));
  // TODAY.taskIds stores order only. A listed parent also hides its child on tag pages.
  const inContext = (k: string) => {
    const t = tasks[k];
    const p = s.project.entities[t.projectId];
    return !p.isArchived && !p.isDone &&
      (today ? day && due(k) === day : t.tagIds.includes(workContextId));
  };
  const rows = a.workContextType === 'PROJECT' ? list : list.filter((k) => {
    const parent = tasks[k].parentId;
    return inContext(k) && (!parent || !inContext(parent));
  });
  requireValid(rows.includes(taskId), 'REFERENCE');
  // The display-only third level can suppress other passable rows (getNestTarget).
  requireValid(!rows.some((k) => tasks[k].parentId && tasks[k].nestedUnderId), 'UNSUPPORTED');
  const shown = new Set(doneTaskIds);
  // TaskService sends NOT-done ids in context order, filtered by row only for Up/Down.
  const open = rows.filter((k) => !tasks[k].isDone);
  const filtered = (direction === 'up' || direction === 'down') && !tasks[taskId].isDone;
  const expected = filtered ? open.filter((k) => shown.has(k)) : open;
  // Planner's Today column instead sends all selectable, untimed rows, including done.
  const planner = today && shown.size > 1 && shown.has(taskId) &&
    isDeepStrictEqual(doneTaskIds, rows.filter((k) => tasks[k].dueWithTime == null));
  requireValid(
    planner ||
      ((tasks[taskId].isDone || shown.has(taskId)) && isDeepStrictEqual(doneTaskIds, expected)),
    'REFERENCE',
  );
  return shown;
}

// validate() has checked the optional section slice and unique ownership per context.
type Sections = {
  entities: Record<string, { id: string; contextType: string; contextId: string; taskIds: string[] }>;
};
function updated<T extends { entities: Record<string, object> }>(
  group: T,
  key: string,
  changes: object,
) {
  return { ...group, entities: { ...group.entities, [key]: { ...group.entities[key], ...changes } } };
}

function templateOrder(
  s: State,
  op: Meta,
  { id: key, changes }: z.infer<typeof templates>['actionPayload']['taskRepeatCfg'],
) {
  checkEntity(op, 'TASK_REPEAT_CFG', key);
  const cfg = s.taskRepeatCfg?.entities[key];
  requireValid(
    s.taskRepeatCfg && cfg?.id === key && cfg.shouldInheritSubtasks === true &&
      (cfg.disableAutoUpdateSubtasks === undefined || cfg.disableAutoUpdateSubtasks === false),
    'REFERENCE',
  );
  const instances = s.task.ids.map((k) => s.task.entities[k]).filter((t) => t.repeatCfgId === key);
  requireValid(instances.length, 'REFERENCE');
  let parent = instances[0];
  if (instances.length > 1) {
    requireValid(
      op.timestamp !== undefined && instances.every((t) => ms.safeParse(t.created).success),
      'REFERENCE',
    );
    const today = logicalDay(s, op.timestamp);
    // SP excludes a copy finished ahead of its day unless every copy was finished early.
    const current = instances.filter((t) => !t.isDone || getRepeatInstanceDay(t, key) <= today);
    parent = (current.length ? current : instances).reduce((a, b) =>
      Number(a.created) > Number(b.created) ? a : b,
    );
  }
  const ids = parent.subTaskIds;
  requireValid(
    !parent.parentId && ids && ids.length === changes.subTaskTemplates.length &&
      changes.subTaskTemplates.every((row, i) => {
        const task = s.task.entities[ids[i]];
        return row.title === task.title && row.notes === task.notes &&
          row.timeEstimate === task.timeEstimate;
      }),
    'REFERENCE',
  );
  return updated(s.taskRepeatCfg, key, changes);
}

export const applyKeyboardOrder: typeof apply = (s, op, payload) => {
  const type = op.actionType;
  requireValid(
    type === updateRule ? op.opType === 'UPD' : keyboardOrderTypes.includes(type) && op.opType === 'MOV',
    'UNSUPPORTED',
  );
  const direction = moves[type as keyof typeof moves];
  const schema = type === updateRule ? templates : Object.hasOwn(children, type) ? child : context;
  const parsed = schema.safeParse(payload);
  requireValid(parsed.success, 'DELTA');
  const a = parsed.data.actionPayload;
  validate(s);
  const before = { ...s, tasks: s.task, projects: s.project };
  const expected: State & typeof before = { ...before };
  if ('taskRepeatCfg' in a) {
    expected.taskRepeatCfg = templateOrder(s, op, a.taskRepeatCfg);
  } else if ('parentId' in a) {
    checkEntity(op, 'TASK', a.id);
    const parent = s.task.entities[a.parentId];
    requireValid(
      parent?.id === a.parentId && parent.subTaskIds &&
        s.task.entities[a.id]?.id === a.id && s.task.entities[a.id].parentId === a.parentId,
      'HIERARCHY',
    );
    const subTaskIds = moved(parent.subTaskIds, a.id, direction);
    expected.tasks = updated(s.task, a.parentId, { subTaskIds });
  } else {
    const { taskId, workContextType, workContextId: key } = a;
    checkEntity(op, workContextType, key);
    const slice = workContextType === 'PROJECT' ? 'projects' : 'tag';
    const group = before[slice];
    const owner = group.entities[key];
    requireValid(
      owner?.id === key && owner.taskIds &&
        (slice === 'tag' || (key !== 'TODAY' && owner.backlogTaskIds && !owner.isArchived && !owner.isDone)),
      'REFERENCE',
    );
    const shown = visibleRows(s, a, owner.taskIds, direction, op.timestamp);
    const taskIds = moved(owner.taskIds, taskId, direction, shown);
    expected[slice] = updated(group, key, { taskIds });
    const sections = s.section as Sections | undefined;
    if (sections) {
      const row = Object.values(sections.entities).find((r) =>
        r.contextType === workContextType && r.contextId === key && r.taskIds.includes(taskId));
      if (row)
        expected.section = updated(sections, row.id, {
          taskIds: moved(row.taskIds, taskId, direction, shown),
        });
    }
  }
  const next = reduce(before, { ...a, type, meta: { isRemote: true } });
  requireValid(isDeepStrictEqual(next, expected), 'REDUCER');
  return {
    ...s,
    task: next.tasks,
    project: next.projects,
    tag: next.tag,
    ...(s.taskRepeatCfg && { taskRepeatCfg: next.taskRepeatCfg }),
    ...(s.section !== undefined && { section: next.section }),
  };
};
