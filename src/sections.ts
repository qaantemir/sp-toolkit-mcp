import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { reduce } from '../vendor/reducers.js';
import type { Change } from './commands';
import { requireValid, type apply, type State } from './state';

const create = '[Section] Add Section';
const edit = '[Section] Update Section';
const deletion = '[Section] Delete Section';
const order = '[Section] Update Section Order';
const place = '[Section] Add Task to Section';
const remove = '[Section] Remove Task from Section';
const kinds = {
  [create]: 'CRT',
  [edit]: 'UPD',
  [deletion]: 'DEL',
  [order]: 'MOV',
  [place]: 'MOV',
  [remove]: 'UPD',
} as const;
export const sectionTypes: string[] = Object.keys(kinds);

const id = z
  .string()
  .min(1)
  .max(255)
  .refine((k) => !(k in Object.prototype) && k !== 'prototype');
const ids = z.array(id).refine((a) => new Set(a).size === a.length);
const section = z.looseObject({
  id,
  contextId: id,
  contextType: z.enum(['PROJECT', 'TAG']),
  title: z.string().max(200),
  isExpanded: z.boolean().optional(),
  taskIds: ids,
});
const slice = z.looseObject({ ids, entities: z.record(id, section) });
type Sections = z.infer<typeof slice>;

function checked(s: State) {
  requireValid(s.section !== undefined, 'MISSING_SLICE');
  const parsed = slice.safeParse(s.section);
  requireValid(parsed.success, 'SNAPSHOT');
  const group = parsed.data;
  requireValid(group.ids.length === Object.keys(group.entities).length, 'REFERENCE');
  const seen = { PROJECT: new Set<string>(), TAG: new Set<string>() };
  const listed = new Map<string, Set<string>>();
  for (const k of group.ids) {
    const row = group.entities[k];
    requireValid(row?.id === k, 'REFERENCE');
    const { contextId, contextType, taskIds } = row;
    const project = s.project.entities[contextId];
    const inProject = contextType === 'PROJECT';
    requireValid(
      inProject ? contextId !== 'TODAY' && project?.id === contextId : contextId === 'TODAY',
      'REFERENCE',
    );
    // SP can retain membership while a main task is hidden in the backlog.
    if (inProject && taskIds.length && !listed.has(contextId))
      listed.set(
        contextId,
        new Set([...(project.taskIds ?? []), ...(project.backlogTaskIds ?? [])]),
      );
    for (const taskId of taskIds) {
      const task = s.task.entities[taskId];
      requireValid(task?.id === taskId && !seen[contextType].has(taskId), 'REFERENCE');
      if (inProject)
        requireValid(
          task.projectId === contextId && !task.parentId && listed.get(contextId)?.has(taskId),
          'REFERENCE',
        );
      seen[contextType].add(taskId);
    }
  }
  return group;
}

export function validateSections(s: State) {
  if (s.section !== undefined) checked(s);
}

export function listSections(s: State, projectId?: string) {
  if (projectId !== undefined)
    requireValid(s.project.entities[projectId]?.id === projectId, 'NOT_FOUND');
  const group = checked(s);
  return group.ids
    .map((k) => group.entities[k])
    .filter(
      (r) => r.contextType === 'PROJECT' && (projectId === undefined || r.contextId === projectId),
    )
    .map(({ id, contextId, title, isExpanded, taskIds }) => ({
      id,
      projectId: contextId,
      title,
      isExpanded: isExpanded ?? true,
      taskIds,
    }));
}

const patch = z
  .strictObject({ title: z.string().optional(), isExpanded: z.boolean().optional() })
  .refine((p) => Object.keys(p).length && Object.values(p).every((v) => v !== undefined));
const action = z.union([
  z.strictObject({
    section: z.strictObject({ ...section.shape, contextType: z.literal('PROJECT') }),
  }),
  z.strictObject({ section: z.strictObject({ id, changes: patch }) }),
  z.strictObject({ id }),
  z.strictObject({ contextId: id, ids: ids.min(1) }),
  z.strictObject({
    sectionId: id,
    taskId: id,
    sourceSectionId: id.nullable(),
    afterTaskId: id.nullable(),
  }),
  z.strictObject({
    sectionId: id,
    taskId: id,
    workContextId: id,
    workContextType: z.literal('PROJECT'),
    workContextAfterTaskId: id.nullable(),
  }),
]);
const envelope = z.strictObject({ actionPayload: action, entityChanges: z.tuple([]) });

function activeProject(s: State, k: string) {
  const p = s.project.entities[k];
  requireValid(
    k !== 'TODAY' && p?.id === k && p.taskIds && p.backlogTaskIds && !p.isArchived && !p.isDone,
    'REFERENCE',
  );
  return p;
}

function current(group: Sections, k: string) {
  const row = group.entities[k];
  requireValid(row?.id === k && row.contextType === 'PROJECT', 'REFERENCE');
  return row;
}

function owner(group: Sections, taskId: string) {
  return (
    group.ids.find((k) => {
      const row = group.entities[k];
      return row.contextType === 'PROJECT' && row.taskIds.includes(taskId);
    }) ?? null
  );
}

function positioned(list: string[], taskId: string, anchor: string | null) {
  const result = list.filter((k) => k !== taskId);
  requireValid(anchor === null || result.includes(anchor), 'REFERENCE');
  result.splice(anchor === null ? 0 : result.indexOf(anchor) + 1, 0, taskId);
  return result;
}

// checked() returns a detached Zod copy. Predict both affected slices on that copy,
// then require the original SP reducers to agree before accepting their result.
function plan(s: State, group: Sections, a: z.infer<typeof action>) {
  let project = s.project;
  function result(actionType: keyof typeof kinds, entityIds: string[]) {
    const change: Change = {
      actionType,
      entityType: 'SECTION',
      opType: kinds[actionType],
      entityId: entityIds[0],
      entityIds,
      payload: { actionPayload: a, entityChanges: [] },
    };
    return { change, section: group, project };
  }
  if ('section' in a) {
    const row = a.section;
    if ('changes' in row) {
      const item = current(group, row.id);
      activeProject(s, item.contextId);
      Object.assign(item, row.changes);
      if (row.changes.title !== undefined) item.title = row.changes.title.trim().slice(0, 200);
      return result(edit, [row.id]);
    }
    activeProject(s, row.contextId);
    requireValid(!group.entities[row.id], 'CONFLICT');
    group.ids.push(row.id);
    group.entities[row.id] = { ...row, title: row.title.trim() };
    return result(create, [row.id]);
  }
  if ('id' in a) {
    activeProject(s, current(group, a.id).contextId);
    delete group.entities[a.id];
    group.ids = group.ids.filter((k) => k !== a.id);
    return result(deletion, [a.id]);
  }
  if ('ids' in a) {
    activeProject(s, a.contextId);
    const selected = new Set(a.ids);
    const slots = group.ids.filter((k) => group.entities[k].contextId === a.contextId);
    requireValid(slots.length === a.ids.length && slots.every((k) => selected.has(k)), 'REFERENCE');
    let i = 0;
    group.ids = group.ids.map((k) => (selected.has(k) ? a.ids[i++] : k));
    return result(order, [...a.ids]);
  }
  const { taskId, sectionId } = a;
  const target = current(group, sectionId);
  const p = activeProject(s, target.contextId);
  const task = s.task.entities[taskId];
  requireValid(
    task?.id === taskId &&
      task.projectId === p.id &&
      !task.parentId &&
      p.taskIds &&
      p.taskIds.includes(taskId) &&
      !p.backlogTaskIds?.includes(taskId),
    'REFERENCE',
  );
  const source = owner(group, taskId);
  if ('sourceSectionId' in a) {
    requireValid(source === a.sourceSectionId, 'REFERENCE');
    const cross = source !== null && source !== sectionId;
    if (cross) {
      const prev = current(group, source);
      prev.taskIds = prev.taskIds.filter((k) => k !== taskId);
    }
    target.taskIds = positioned(target.taskIds, taskId, a.afterTaskId);
    return result(place, cross ? [source, sectionId] : [sectionId]);
  }
  const anchor = a.workContextAfterTaskId;
  requireValid(
    source === sectionId &&
      a.workContextId === p.id &&
      (anchor === null || owner(group, anchor) === null),
    'REFERENCE',
  );
  target.taskIds = target.taskIds.filter((k) => k !== taskId);
  const taskIds = positioned(p.taskIds, taskId, anchor);
  project = { ...project, entities: { ...project.entities, [p.id]: { ...p, taskIds } } };
  return result(remove, [sectionId]);
}

function prepare(s: State, group: Sections, input: unknown) {
  const parsed = action.safeParse(input);
  requireValid(parsed.success, 'INVALID_PARAMS');
  const a = parsed.data;
  if ('section' in a) {
    const title = 'changes' in a.section ? a.section.changes.title : a.section.title;
    if (title !== undefined)
      requireValid(title && title === title.trim() && title.length <= 200, 'INVALID_PARAMS');
  }
  if ('taskId' in a) {
    const anchor = 'afterTaskId' in a ? a.afterTaskId : a.workContextAfterTaskId;
    for (const k of [a.taskId, anchor]) {
      if (k === null) continue;
      const task = s.task.entities[k];
      requireValid(
        task &&
          !task.isDone &&
          !task.parentId &&
          s.project.entities[task.projectId]?.taskIds?.includes(k),
        'REFERENCE',
      );
      requireValid(!/^SP-TEST-/i.test(task.title.trim()), 'FORBIDDEN');
    }
  }
  return plan(s, group, a).change;
}

export function createSection(s: State, projectId: string, title: string): Change {
  return prepare(s, checked(s), {
    section: {
      id: crypto.randomUUID(),
      contextId: projectId,
      contextType: 'PROJECT',
      title,
      isExpanded: true,
      taskIds: [],
    },
  });
}

export function updateSection(s: State, id: string, changes: z.infer<typeof patch>): Change {
  return prepare(s, checked(s), { section: { id, changes } });
}

export function deleteSection(s: State, id: string, title: string): Change {
  const group = checked(s);
  const row = current(group, id);
  requireValid(row.title === title && !row.taskIds.length, 'CONFLICT');
  return prepare(s, group, { id });
}

export function reorderSections(s: State, id: string, ids: string[]): Change {
  const group = checked(s);
  requireValid(ids[0] === id && ids.length >= 2 && ids.length <= 100, 'INVALID_PARAMS');
  return prepare(s, group, { contextId: current(group, id).contextId, ids });
}

export function addTaskToSection(
  s: State,
  id: string,
  taskId: string,
  afterTaskId: string | null,
  targetSectionId = id,
): Change {
  const group = checked(s);
  const sourceSectionId = owner(group, taskId);
  requireValid((sourceSectionId ?? targetSectionId) === id, 'REFERENCE');
  return prepare(s, group, { sectionId: targetSectionId, sourceSectionId, taskId, afterTaskId });
}

export function removeTaskFromSection(
  s: State,
  id: string,
  taskId: string,
  afterTaskId: string | null,
): Change {
  const group = checked(s);
  return prepare(s, group, {
    sectionId: id,
    taskId,
    workContextId: current(group, id).contextId,
    workContextType: 'PROJECT',
    workContextAfterTaskId: afterTaskId,
  });
}

export const applySection: typeof apply = (s, op, payload) => {
  const parsed = envelope.safeParse(payload);
  requireValid(parsed.success, 'DELTA');
  const a = parsed.data.actionPayload;
  const { change, section, project } = plan(s, checked(s), a);
  requireValid(
    op.entityType === change.entityType &&
      op.opType === change.opType &&
      op.actionType === change.actionType,
    'UNSUPPORTED',
  );
  requireValid(
    op.entityId === change.entityId &&
      isDeepStrictEqual(
        op.entityIds === undefined ? [op.entityId] : op.entityIds,
        change.entityIds,
      ),
    'REFERENCE',
  );
  const before = { ...s, tasks: s.task, projects: s.project };
  const next = reduce(before, { type: change.actionType, ...a });
  requireValid(isDeepStrictEqual(next, { ...before, section, projects: project }), 'REDUCER');
  const result = { ...s, section: next.section, project: next.projects };
  validateSections(result);
  return result;
};
