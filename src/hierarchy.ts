import { z } from 'zod';
import { reCalcTimesForParentIfParent, reduce } from '../vendor/reducers.js';
import type { Change } from './commands';
import { type apply, requireValid, type State, validate } from './state';

const add = '[Task] Add SubTask';
const sub = '[Task Shared] convertToSubTask';
const main = '[Task Shared] convertToMainTask';
const move = '[Task] Move sub task';
export const hierarchyTypes = [sub, main, move];

export function tree(s: State, id: string) {
  const task = s.task.entities[id];
  requireValid(task, 'NOT_FOUND');
  requireValid(!task.parentId && task.subTaskIds, 'HIERARCHY');
  const subTasks = task.subTaskIds.map(k => s.task.entities[k]);
  for (const t of [task, ...subTasks]) {
    requireValid(t && t.projectId === task.projectId && (t === task || t.parentId === id), 'HIERARCHY');
    requireValid(!/^SP-TEST-/i.test(t.title.trim()), 'FORBIDDEN');
    requireValid(!t.issueId && !t.issueProviderId && !t.repeatCfgId, 'UNSUPPORTED');
  }
  return {...task, subTasks};
}

function parentTarget(s: State, id: string) {
  const t = tree(s, id);
  requireValid(!t.isDone && s.project.entities[t.projectId]?.taskIds?.includes(id), 'HIERARCHY');
  // SP recalculates both totals on reparenting. Reject losing time tracked
  // directly on the parent instead of silently lowering the balance.
  const recalculated = reCalcTimesForParentIfParent(id, s.task).entities[id];
  requireValid(t.timeSpent === recalculated.timeSpent && t.timeEstimate === recalculated.timeEstimate, 'UNSUPPORTED');
  return t;
}

export function moveSubtask(s: State, taskId: string, targetTaskId: string, afterTaskId: string|null): Change {
  const task = s.task.entities[taskId];
  requireValid(task?.parentId && !task.subTaskIds?.length, 'HIERARCHY');
  const srcTaskId = task.parentId;
  const source = parentTarget(s, srcTaskId);
  const target = parentTarget(s, targetTaskId);
  requireValid(source.subTaskIds?.includes(taskId) &&
    (afterTaskId === null || (afterTaskId !== taskId && target.subTaskIds?.includes(afterTaskId))),
    'REFERENCE');
  return {...change(move, taskId, {taskId, srcTaskId, targetTaskId, afterTaskId}), opType: 'MOV'};
}

function plain(s: State, id: string, allowTagsAndEstimate = false) {
  const t = s.task.entities[id];
  requireValid(t?.id === id && t.subTaskIds, 'REFERENCE');
  requireValid(
    !t.isDone &&
      !t.repeatCfgId &&
      !t.issueId &&
      !t.issueProviderId &&
      !t.issueType &&
      !t.dueDay &&
      !t.dueWithTime &&
      !t.reminderId &&
      !t.remindAt &&
      (allowTagsAndEstimate ? t.tagIds.every(k=>!['TODAY','EM_IMPORTANT','EM_URGENT','KANBAN_IN_PROGRESS'].includes(k)
        && s.tag.entities[k]?.taskIds?.includes(id)) : !t.tagIds.length) &&
      t.timeSpent === 0 &&
      (allowTagsAndEstimate || t.timeEstimate === 0) &&
      t.timeSpentOnDay &&
      !Object.keys(t.timeSpentOnDay).length,
    'UNSUPPORTED',
  );
  return t;
}

function standalone(s: State, id: string) {
  const t = plain(s, id, true);
  requireValid(
    !t.parentId && !t.subTaskIds?.length && s.project.entities[t.projectId]?.taskIds?.includes(id),
    'HIERARCHY',
  );
  return t;
}

function change(actionType: string, entityId: string, actionPayload: object): Change {
  return {
    actionType,
    entityId,
    entityType: 'TASK',
    opType: actionType === add ? 'CRT' : 'UPD',
    payload: { actionPayload, entityChanges: [] },
  };
}

export function createSubtask(
  s: State,
  parentId: string,
  title: string,
  id = crypto.randomUUID() as string,
  created = Date.now(),
): Change {
  const { projectId } = parentTarget(s, parentId);
  requireValid(id && id !== 'prototype' && !s.task.entities[id], 'CONFLICT');
  requireValid(
    title.trim() &&
      title === title.trim() &&
      title.length <= 500 &&
      Number.isSafeInteger(created) &&
      created >= 0,
    'INVALID_PARAMS',
  );
  return change(add, id, {
    parentId,
    task: {
      id,
      parentId,
      projectId,
      title,
      created,
      subTaskIds: [],
      tagIds: [],
      attachments: [],
      timeSpentOnDay: {},
      timeSpent: 0,
      timeEstimate: 0,
      isDone: false,
    },
  });
}

export function convertToSubTask(s: State, taskId: string, targetParentId: string): Change {
  const task = standalone(s, taskId);
  const parent = parentTarget(s, targetParentId);
  requireValid(taskId !== targetParentId && task.projectId === parent.projectId, 'HIERARCHY');
  return change(sub, taskId, { taskId, targetParentId, afterTaskId: null });
}

export function convertToMainTask(s: State, id: string, modified = Date.now()): Change {
  const task = plain(s, id);
  requireValid(task.parentId && !task.subTaskIds?.length, 'HIERARCHY');
  const parent = parentTarget(s, task.parentId);
  requireValid(
    !parent.parentId &&
      parent.projectId === task.projectId &&
      parent.subTaskIds?.includes(id) && !parent.tagIds.length &&
      s.project.entities[task.projectId]?.taskIds?.includes(parent.id),
    'HIERARCHY',
  );
  requireValid(Number.isSafeInteger(modified) && modified >= 0, 'INVALID_PARAMS');
  return change(main, id, { task, parentTagIds: [], isPlanForToday: false, modified });
}

const envelope = z.strictObject({
  actionPayload: z.union([
    z.strictObject({ taskId: z.string(), srcTaskId: z.string(), targetTaskId: z.string(),
      afterTaskId:z.string().nullable() }),
    z.strictObject({ taskId: z.string(), targetParentId: z.string(), afterTaskId: z.null() }),
    z.strictObject({
      task: z.looseObject({ id: z.string(), parentId: z.string(), projectId: z.string() }),
      parentTagIds: z.tuple([]),
      isPlanForToday: z.literal(false),
      today: z.iso.date().optional(),
      modified: z.int().nonnegative(),
    }),
  ]),
  entityChanges: z.tuple([]),
});

export const applyHierarchy: typeof apply = (s, op, payload) => {
  const parsed = envelope.safeParse(payload);
  requireValid(parsed.success, 'DELTA');
  const a = parsed.data.actionPayload;
  const nesting = 'taskId' in a;
  const moving = 'srcTaskId' in a;
  const id = nesting ? a.taskId : a.task.id;
  requireValid(
    op.actionType === (moving ? move : nesting ? sub : main) &&
      op.entityType === 'TASK' &&
      op.opType === (moving ? 'MOV' : 'UPD') &&
      op.entityId === id &&
      (!op.entityIds || (op.entityIds.length === 1 && op.entityIds[0] === id)),
    'REFERENCE',
  );
  const parentId = moving ? a.targetTaskId : nesting ? a.targetParentId : a.task.parentId;
  if (moving) requireValid(s.task.entities[id]?.parentId === a.srcTaskId, 'REFERENCE');
  if (!nesting) {
    const stored = s.task.entities[id];
    requireValid(
      stored?.parentId === parentId && stored.projectId === a.task.projectId,
      'REFERENCE',
    );
  }
  // Use the current task for parent cleanup, never a remote copy of its time fields.
  const action = moving ? moveSubtask(s, id, parentId, a.afterTaskId) :
    nesting ? convertToSubTask(s, id, parentId) : convertToMainTask(s, id, a.modified);
  const r = reduce(
    { ...s, tasks: s.task, projects: s.project },
    { type: action.actionType, ...action.payload.actionPayload },
  );
  const next = {
    ...s,
    task: r.tasks,
    project: r.projects,
    tag: r.tag,
    planner: r.planner,
    section: r.section,
  };
  validate(next);
  if (moving) {
    const siblings = next.task.entities[parentId].subTaskIds!;
    requireValid(siblings.indexOf(id) === (a.afterTaskId === null ? 0 : siblings.indexOf(a.afterTaskId) + 1), 'REDUCER');
  }
  requireValid(
    next.task.entities[id]?.parentId === (nesting ? parentId : undefined) &&
      next.task.entities[parentId]?.subTaskIds?.includes(id) === nesting,
    'REDUCER',
  );
  return next;
};
