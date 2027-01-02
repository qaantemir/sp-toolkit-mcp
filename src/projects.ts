import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { DEFAULT_PROJECT, reduce } from '../vendor/reducers.js';
import type { Change } from './commands';
import { requireValid, type apply, type State } from './state';
import { tracking } from './sessions';
import { readMenu } from './menu';

const deletion = '[Task Shared] deleteProject';
export const projectTypes: string[] = [deletion];

function change(
  actionType: string,
  entityId: string,
  actionPayload: object,
  opType: Change['opType'] = 'UPD',
): Change {
  return {
    actionType,
    entityId,
    entityType: 'PROJECT',
    opType,
    payload: { actionPayload, entityChanges: [] },
  };
}

function checkTitle(s: State, title: string) {
  requireValid(title && title === title.trim() && title.length <= 500, 'INVALID_PARAMS');
  requireValid(
    !Object.values(s.project.entities).some(
      (p) => p.title.trim().toLowerCase() === title.toLowerCase(),
    ),
    'CONFLICT',
  );
}

// Include map keys (time tracking) and unknown slices, including both archives.
function references(value: unknown, id: string): boolean {
  if (!value || typeof value !== 'object') return value === id;
  return (
    (!Array.isArray(value) && Object.hasOwn(value, id)) ||
    Object.values(value).some((v) => references(v, id))
  );
}

function checkId(id: string) {
  requireValid(
    id && id !== 'INBOX_PROJECT' && id !== 'prototype' && !(id in Object.prototype),
    'UNSUPPORTED',
  );
}

export function createProject(
  s: State,
  title: string,
  id: string,
  isEnableBacklog = false,
): Change {
  checkId(id);
  checkTitle(s, title);
  requireValid(!references(s, id), 'CONFLICT');
  return change(
    '[Project] Add Project',
    id,
    { project: { ...structuredClone(DEFAULT_PROJECT), id, title, isEnableBacklog } },
    'CRT',
  );
}

function lifecycleProject(s: State, id: string) {
  checkId(id);
  const { project } = s;
  const p = project.entities[id];
  requireValid(p?.id === id && project.ids.includes(id), 'REFERENCE');
  requireValid(
    p.taskIds && p.backlogTaskIds && p.noteIds &&
      typeof p.isArchived === 'boolean' &&
      typeof p.isDone === 'boolean' &&
      (p.isDone
        ? p.isArchived && Number.isSafeInteger(p.doneOn) && Number(p.doneOn) >= 0
        : p.doneOn === null),
    'UNSUPPORTED',
  );
  return p;
}

export function updateProject(s: State, id: string, title: string): Change {
  checkId(id);
  requireValid(s.project.entities[id]?.id===id,'NOT_FOUND');
  checkTitle(s, title);
  return change('[Project] Update Project', id, { project: { id, changes: { title } } });
}

export function setProjectHidden(s:State,id:string,hidden:boolean):Change {
  checkId(id);
  const project=s.project.entities[id];
  requireValid(project?.id===id,'NOT_FOUND');
  requireValid(!project.isArchived && typeof project.isHiddenFromMenu==='boolean','UNSUPPORTED');
  requireValid(project.isHiddenFromMenu!==hidden,'CONFLICT');
  return change('[Project] Toggle hide from menu',id,{id});
}

export function archiveProject(s: State, id: string): Change {
  requireValid(!lifecycleProject(s, id).isArchived, 'CONFLICT');
  return change('[Project] Archive Project', id, { id });
}

export function unarchiveProject(s: State, id: string): Change {
  const p = lifecycleProject(s, id);
  requireValid(p.isArchived && !p.isDone, 'CONFLICT');
  return change('[Project] Unarchive Project', id, { id });
}

export function completeProject(s: State, id: string, doneOn: number): Change {
  requireValid(Number.isSafeInteger(doneOn) && doneOn >= 0, 'INVALID_PARAMS');
  requireValid(!lifecycleProject(s, id).isArchived, 'CONFLICT');
  // SP resolves unfinished work separately, before dispatching Complete Project.
  requireValid(s.task.ids.every(k => {
    const task = s.task.entities[k];
    return task.projectId !== id || task.isDone === true;
  }), 'UNSUPPORTED');
  return change('[Project] Complete Project', id, { id, doneOn });
}

export function reopenProject(s: State, id: string): Change {
  requireValid(lifecycleProject(s, id).isDone, 'CONFLICT');
  return change('[Project] Reopen Project', id, { id });
}

const envelope = z.strictObject({
  actionPayload: z.strictObject({
    projectId: z.string().min(1),
    noteIds: z.tuple([]),
    allTaskIds: z.tuple([]),
    projectDeleteWins: z.literal(true),
  }),
  entityChanges: z.tuple([]),
});

function deletable(s: State, id: string) {
  const p = lifecycleProject(s, id);
  const { project, menuTree:_menuTree, ...other } = s;
  const { [id]: _target, ...others } = project.entities;
  const { ids:_ids, entities:_entities, ...metadata } = project;
  requireValid(!references([other, others, metadata], id) &&
    p.taskIds?.length === 0 && p.backlogTaskIds?.length === 0 && p.noteIds?.length === 0,
    'UNSUPPORTED');
  const { title, isArchived, isDone, doneOn } = p;
  requireValid(
    isDeepStrictEqual(p, {
      ...DEFAULT_PROJECT,
      id,
      title,
      isArchived,
      isDone,
      doneOn,
      isEnableBacklog: p.isEnableBacklog === true,
    }),
    'UNSUPPORTED',
  );
  return p;
}

export function deleteProject(s: State, id: string, title: string, sessionDates?:string[]): Change {
  requireValid(s.project.entities[id]?.title === title, 'CONFLICT');
  const active = tracking.safeParse(s.timeTracking);
  const days = active.success && active.data.project[id];
  if (days || sessionDates)
    requireValid(days && sessionDates && isDeepStrictEqual(Object.keys(days).sort(),[...sessionDates].sort()),'FORBIDDEN');
  const op = change(
    deletion,
    id,
    { projectId: id, noteIds: [], allTaskIds: [], projectDeleteWins: true },
    'DEL',
  );
  applyProject(s, op, op.payload);
  return op;
}

export function applyProject(s: State, op: Parameters<typeof apply>[1], payload: unknown): State {
  requireValid(
    op.actionType === deletion && op.entityType === 'PROJECT' && op.opType === 'DEL',
    'UNSUPPORTED',
  );
  const result = envelope.safeParse(payload);
  requireValid(result.success, 'DELTA');
  const { projectId: id } = result.data.actionPayload;
  requireValid(
    op.entityId === id && (!op.entityIds || (op.entityIds.length === 1 && op.entityIds[0] === id)),
    'REFERENCE',
  );
  const active = tracking.safeParse(s.timeTracking);
  let timeTracking = s.timeTracking;
  if (active.success && active.data.project[id]) {
    delete active.data.project[id];
    timeTracking = active.data;
  }
  deletable({...s,timeTracking}, id);
  const before = { ...s, tasks: s.task, projects: s.project };
  const next = reduce(before, { type: deletion, ...result.data.actionPayload });
  const entities = { ...s.project.entities };
  delete entities[id];
  const project = { ...s.project, ids: s.project.ids.filter((k) => k !== id), entities };
  // The task reducer materializes an absent currentTaskId as undefined.
  const tasks = { currentTaskId: undefined, ...s.task };
  const expected = { ...before, projects: project, tasks, ...(s.timeTracking !== undefined && {timeTracking}) };
  if (s.menuTree) {
    const {tree:projectTree,nodes} = readMenu(s,'p');
    const entry = nodes.get(id);
    if (entry?.node.k === 'p') entry.siblings.splice(entry.siblings.indexOf(entry.node),1);
    Object.assign(expected, { menuTree: { ...s.menuTree, projectTree } });
  }
  requireValid(
    isDeepStrictEqual({ ...next, tasks: { currentTaskId: undefined, ...next.tasks } }, expected) &&
      !references(next.menuTree, id),
    'REDUCER',
  );
  return { ...s, project, menuTree: next.menuTree, timeTracking:next.timeTracking };
}
