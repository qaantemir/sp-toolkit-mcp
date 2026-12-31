import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { reduce } from '../vendor/reducers.js';
import type { Change } from './commands';
import { requireValid, type apply, type State } from './state';
export { reorderTags } from './tags';
import { reorderMenu } from './menu';
import { listSections } from './sections';

const order = '[Note] Update Note Order';
const update = '[Note] Update Note';
const moveTask = '[WorkContextMeta] Move Task in Today';
export const orderingTypes: string[] = [order, update, moveTask];
const id = z
  .string()
  .min(1)
  .refine((k) => !Object.hasOwn(Object.prototype, k) && k !== 'prototype');
const position = z.strictObject({
  taskId: id,
  afterTaskId: id.nullable(),
  workContextType: z.literal('PROJECT'),
  workContextId: id,
  src: z.literal('UNDONE'),
  target: z.literal('UNDONE'),
});
export function reorderTasks(s: State, taskId: string, afterTaskId: string | null): Change {
  const task = s.task.entities[taskId];
  requireValid(task && !task.isDone && !task.parentId && !task.sectionId, 'REFERENCE');
  const workContextId = task.projectId;
  if (s.section !== undefined)
    requireValid(!listSections(s,workContextId).some(({taskIds}) =>
      taskIds.includes(taskId) || (afterTaskId && taskIds.includes(afterTaskId))), 'REFERENCE');
  const project = s.project.entities[workContextId];
  requireValid(
    project?.taskIds?.includes(taskId) && !project.isDone && !project.isArchived,
    'REFERENCE',
  );
  if (afterTaskId !== null) {
    const anchor = s.task.entities[afterTaskId];
    requireValid(
      anchor &&
        afterTaskId !== taskId &&
        !anchor.isDone &&
        !anchor.sectionId &&
        project.taskIds?.includes(afterTaskId),
      'REFERENCE',
    );
  }
  return {
    actionType: moveTask,
    entityType: 'PROJECT',
    entityId: workContextId,
    opType: 'MOV',
    payload: {
      actionPayload: {
        taskId,
        afterTaskId,
        workContextId,
        workContextType: 'PROJECT',
        src: 'UNDONE',
        target: 'UNDONE',
      },
      entityChanges: [],
    },
  };
}
const move = z.strictObject({
  ids: z
    .array(id)
    .min(1)
    .refine((a) => new Set(a).size === a.length),
  activeContextType: z.enum(['PROJECT', 'TAG']),
  activeContextId: id,
});
const edit = z.strictObject({
  note: z.strictObject({
    id,
    changes: z.union([
      z.strictObject({ content: z.string().optional(), modified: z.int().nonnegative().optional(),isLock:z.boolean().optional() })
        .refine(c=>c.content!==undefined || c.isLock!==undefined),
      z.strictObject({ isPinnedToToday: z.boolean() }),
    ]),
  }),
});

function permutation(current: string[], ids: string[]) {
  const wanted = new Set(ids);
  requireValid(
    wanted.size === ids.length &&
      current.length === ids.length &&
      new Set(current).size === current.length &&
      current.every((k) => wanted.has(k)),
    'REFERENCE',
  );
}

export function reorderProjects(s: State, ids: string[]): Change {
  return reorderMenu(s,'p',ids);
}

function membership(s: State, projectId: string | null) {
  requireValid(s.note, 'REFERENCE');
  const current = projectId === null ? s.note.todayOrder : s.project.entities[projectId]?.noteIds;
  requireValid(current, 'REFERENCE');
  permutation(
    Object.values(s.note.entities)
      .filter((n) => (projectId === null ? n.isPinnedToToday === true : n.projectId === projectId))
      .map((n) => n.id),
    current,
  );
  return current;
}

type NoteMove = Omit<Change, 'opType'> & { opType: 'MOV'; entityIds: string[] };
export function reorderNotes(s: State, projectId: string | null, ids: string[]): NoteMove {
  requireValid(ids.length, 'INVALID_PARAMS');
  permutation(membership(s, projectId), ids);
  return {
    actionType: order,
    entityType: 'NOTE',
    entityId: ids[0],
    entityIds: [...ids],
    opType: 'MOV',
    payload: {
      actionPayload: {
        ids: [...ids],
        activeContextType: projectId === null ? 'TAG' : 'PROJECT',
        activeContextId: projectId ?? 'TODAY',
      },
      entityChanges: [],
    },
  };
}

function checkPin(s: State, k: string, pinned: boolean) {
  const n = s.note?.entities[k];
  requireValid(
    n?.id === k && typeof pinned === 'boolean' && typeof n.isPinnedToToday === 'boolean',
    'REFERENCE',
  );
  requireValid(n.isPinnedToToday === s.note?.todayOrder.includes(k), 'REFERENCE');
  requireValid(
    n.projectId === null ? pinned : s.project.entities[n.projectId]?.noteIds?.includes(k),
    'REFERENCE',
  );
  return n;
}
export function setNotePinned(s: State, k: string, pinned: boolean): Change {
  requireValid(checkPin(s, k, pinned).isPinnedToToday !== pinned, 'CONFLICT');
  return {
    actionType: update,
    entityType: 'NOTE',
    entityId: k,
    opType: 'UPD',
    payload: {
      actionPayload: { note: { id: k, changes: { isPinnedToToday: pinned } } },
      entityChanges: [],
    },
  };
}

export function applyOrdering(s: State, op: Parameters<typeof apply>[1], payload: unknown): State {
  const envelope = z
    .strictObject({ actionPayload: z.unknown(), entityChanges: z.tuple([]) })
    .safeParse(payload);
  requireValid(envelope.success, 'DELTA');
  const run = (action: object) =>
    reduce({ ...s, tasks: s.task, projects: s.project }, { ...action, type: op.actionType });
  if (op.actionType === moveTask) {
    const parsed = position.safeParse(envelope.data.actionPayload);
    requireValid(parsed.success && op.entityType === 'PROJECT' && op.opType === 'MOV', 'DELTA');
    const { taskId, afterTaskId, workContextId: k } = parsed.data;
    requireValid(
      op.entityId === k &&
        (!op.entityIds || isDeepStrictEqual(op.entityIds, [k])) &&
        reorderTasks(s, taskId, afterTaskId).entityId === k,
      'REFERENCE',
    );
    const expected = s.project.entities[k].taskIds!.filter((id) => id !== taskId);
    expected.splice(afterTaskId === null ? 0 : expected.indexOf(afterTaskId) + 1, 0, taskId);
    const next = run(parsed.data);
    requireValid(isDeepStrictEqual(next.projects.entities[k].taskIds, expected), 'REDUCER');
    return { ...s, project: next.projects };
  }
  requireValid(s.note && op.entityType === 'NOTE', 'REFERENCE');
  if (op.actionType === update) {
    const parsed = edit.safeParse(envelope.data.actionPayload);
    requireValid(parsed.success && op.opType === 'UPD', 'DELTA');
    const { id: k, changes } = parsed.data.note;
    requireValid(
      op.entityId === k &&
        (!op.entityIds || isDeepStrictEqual(op.entityIds, [k])) &&
        s.note.entities[k]?.id === k,
      'REFERENCE',
    );
    let today = s.note.todayOrder;
    if ('isPinnedToToday' in changes) {
      checkPin(s, k, changes.isPinnedToToday);
      if (!changes.isPinnedToToday) today = today.filter((id) => id !== k);
      else if (!today.includes(k)) today = [k, ...today];
    }
    const next = run(parsed.data);
    requireValid(
      isDeepStrictEqual(next.note.entities[k], { ...s.note.entities[k], ...changes }) &&
        isDeepStrictEqual(next.note.todayOrder, today),
      'REDUCER',
    );
    return { ...s, note: next.note };
  }
  requireValid(op.actionType === order && op.opType === 'MOV', 'UNSUPPORTED');
  const parsed = move.safeParse(envelope.data.actionPayload);
  requireValid(parsed.success, 'DELTA');
  const { ids, activeContextId: k, activeContextType } = parsed.data;
  const project = activeContextType === 'PROJECT';
  requireValid(
    (project || k === 'TODAY') && op.entityId === ids[0] && isDeepStrictEqual(op.entityIds, ids),
    'REFERENCE',
  );
  const current = membership(s, project ? k : null);
  // Concurrent additions stay in front; deleted or moved notes cannot reappear.
  const requested = new Set(ids),
    present = new Set(current);
  const expected = [
    ...current.filter((id) => !requested.has(id)),
    ...ids.filter((id) => present.has(id)),
  ];
  const next = run(parsed.data);
  requireValid(
    isDeepStrictEqual(project ? next.projects.entities[k].noteIds : next.note.todayOrder, expected),
    'REDUCER',
  );
  return { ...s, note: next.note, project: next.projects };
}
