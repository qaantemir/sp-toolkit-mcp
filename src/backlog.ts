import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { reduce } from '../vendor/reducers.js';
import type { Change } from './commands';
import { requireValid, validate, type apply, type State } from './state';

const up = '[Project] Move Task Up in Backlog';
const down = '[Project] Move Task Down in Backlog';
const top = '[Project] Move Task to Top in Backlog';
const bottom = '[Project] Move Task to Bottom in Backlog';
const move = '[Project] Move Task in Backlog';
const toBacklog = '[Project] Move Task from regular to backlog';
const toRegular = '[Project] Move Task from backlog to regular';
const moveAll = '[Project] Move all backlog tasks to regular';

const id = z
  .string()
  .min(1)
  .max(255)
  .refine((k) => k === k.trim() && !(k in Object.prototype) && k !== 'prototype');
const target = z.strictObject({ taskId: id, workContextId: id });
const anchored = target.extend({ afterTaskId: id.nullable() });
const keyboard = target.extend({ doneBacklogTaskIds: z.array(id) });
const shapes = {
  [up]: keyboard,
  [down]: keyboard,
  [top]: keyboard,
  [bottom]: keyboard,
  [move]: anchored,
  [toBacklog]: anchored,
  [toRegular]: anchored.extend({ src: z.literal('BACKLOG'), target: z.enum(['UNDONE', 'DONE']) }),
  [moveAll]: z.strictObject({ projectId: id }),
};
export const backlogTypes = Object.keys(shapes);

function placed(
  source: string[],
  destination: string[],
  { taskId, afterTaskId }: z.infer<typeof anchored>,
  append = false,
) {
  const ids = destination.filter((k) => k !== taskId);
  if (afterTaskId === null) {
    if (append) ids.push(taskId);
    else ids.unshift(taskId);
  } else {
    const anchor = ids.indexOf(afterTaskId);
    requireValid(anchor !== -1, 'REFERENCE');
    ids.splice(anchor + 1, 0, taskId);
  }
  // SP #8469: a transfer replayed over a snapshot may already be in its exact slot.
  requireValid(source.includes(taskId) || isDeepStrictEqual(ids, destination), 'REFERENCE');
  return ids;
}

function position(s: State, type: string, a: z.infer<typeof keyboard>, list: string[]) {
  const from = list.indexOf(a.taskId);
  requireValid(from !== -1, 'REFERENCE');

  // The wire name is inverted. Up/Down can carry only the open rows visible in a filtered list.
  const shown = new Set(a.doneBacklogTaskIds);
  const open = list.filter((k) => !s.task.entities[k].isDone);
  const filtered = (type === up || type === down) && shown.size > 0;
  requireValid(
    isDeepStrictEqual(a.doneBacklogTaskIds, filtered ? open.filter((k) => shown.has(k)) : open) &&
      (s.task.entities[a.taskId].isDone || shown.has(a.taskId)),
    'REFERENCE',
  );
  if (type === top) return 0;
  if (type === bottom) return list.length - 1;
  // SP's arrayMoveLeftUntil stops at zero, but arrayMoveRightUntil stays put at the edge.
  if (type === up) return Math.max(0, list.findLastIndex((k, i) => i < from && shown.has(k)));
  const next = list.findIndex((k, i) => i > from && shown.has(k));
  return next === -1 ? from : next;
}

export const applyBacklog: typeof apply = (s, op, payload) => {
  const { actionType: type, entityType, entityId, entityIds, opType } = op;
  const bulk = type === moveAll;
  requireValid(
    Object.hasOwn(shapes, type) &&
      entityType === (bulk ? 'PROJECT' : 'TASK') &&
      opType === (bulk ? 'UPD' : 'MOV'),
    'UNSUPPORTED',
  );
  const parsed = z
    .strictObject({
      actionPayload: shapes[type as keyof typeof shapes],
      entityChanges: z.tuple([]),
    })
    .safeParse(payload);
  requireValid(parsed.success, 'DELTA');
  const a = parsed.data.actionPayload;
  const projectId = 'projectId' in a ? a.projectId : a.workContextId;
  const key = 'taskId' in a ? a.taskId : projectId;
  const project = s.project.entities[projectId];
  requireValid(
    entityId === key &&
      (entityIds === undefined || isDeepStrictEqual(entityIds, [key])) &&
      projectId !== 'TODAY' &&
      project?.id === projectId &&
      s.project.ids.includes(projectId) &&
      (project.isEnableBacklog === true || (bulk && project.isEnableBacklog === false)) &&
      !project.isArchived &&
      !project.isDone &&
      Array.isArray(project.taskIds) &&
      Array.isArray(project.backlogTaskIds),
    'REFERENCE',
  );
  // Validate both lists before reduction: moveItemAfterAnchor can insert an absent task.
  validate(s);
  let { taskIds, backlogTaskIds } = project;
  if ('projectId' in a) {
    taskIds = [...taskIds, ...backlogTaskIds];
    backlogTaskIds = [];
  } else if ('target' in a) {
    // DONE affects placement only. The author's effect logs completion separately.
    taskIds = placed(backlogTaskIds, taskIds, a, a.target === 'DONE');
    backlogTaskIds = backlogTaskIds.filter((k) => k !== a.taskId);
  } else if ('afterTaskId' in a) {
    const transfer = type === toBacklog;
    backlogTaskIds = placed(transfer ? taskIds : backlogTaskIds, backlogTaskIds, a);
    if (transfer) taskIds = taskIds.filter((k) => k !== a.taskId);
  } else {
    const index = position(s, type, a, backlogTaskIds);
    backlogTaskIds = backlogTaskIds.filter((k) => k !== a.taskId);
    backlogTaskIds.splice(index, 0, a.taskId);
  }
  const projects = {
    ...s.project,
    entities: { ...s.project.entities, [projectId]: { ...project, taskIds, backlogTaskIds } },
  };
  const before = { ...s, tasks: s.task, projects: s.project };
  const meta = { entityType, entityId, entityIds, opType, isPersistent: true, isRemote: true };
  const next = reduce(before, { ...a, type, meta });
  requireValid(isDeepStrictEqual(next, { ...before, projects }), 'REDUCER');
  return { ...s, project: next.projects };
};

export function moveAllBacklogToRegular(
  s: State,
  projectId: string,
  expectedTaskIds: readonly string[],
): Change {
  requireValid(
    id.safeParse(projectId).success && z.array(id).min(1).safeParse(expectedTaskIds).success,
    'INVALID_PARAMS',
  );
  const project = s.project.entities[projectId];
  requireValid(project?.isEnableBacklog === true && project.backlogTaskIds, 'REFERENCE');
  // The wire action contains only projectId, never a caller-selected subset.
  requireValid(isDeepStrictEqual(project.backlogTaskIds, expectedTaskIds), 'CONFLICT');
  const change: Change = {
    actionType: moveAll,
    entityType: 'PROJECT',
    entityId: projectId,
    opType: 'UPD',
    payload: { actionPayload: { projectId }, entityChanges: [] },
  };
  applyBacklog(s, change, change.payload);
  for (const k of expectedTaskIds)
    for (const member of [k, ...(s.task.entities[k].subTaskIds ?? [])])
      requireValid(!/^SP-TEST-/i.test(s.task.entities[member].title.trim()), 'FORBIDDEN');
  return change;
}

export function reorderBacklog(s: State, id: string, afterTaskId: string | null): Change {
  const task = s.task.entities[id];
  requireValid(task?.id === id, 'REFERENCE');
  const change: Change = {
    actionType: move,
    entityType: 'TASK',
    entityId: id,
    opType: 'MOV',
    payload: {
      actionPayload: { taskId: id, afterTaskId, workContextId: task.projectId },
      entityChanges: [],
    },
  };
  applyBacklog(s, change, change.payload);
  for (const k of [id, afterTaskId])
    if (k !== null) requireValid(!/^SP-TEST-/i.test(s.task.entities[k].title.trim()), 'FORBIDDEN');
  return change;
}
