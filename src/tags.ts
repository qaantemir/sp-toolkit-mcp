import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import { readMenu, reorderMenu } from './menu';
import { reduce } from '../vendor/reducers.js';
import { SUPER_SYNC_MAX_ENTITY_IDS_PER_OP } from '../vendor/supersync-http-constants';
import type { Change } from './commands';
import { requireValid, type apply, type State } from './state';

const deletion = '[Tag] Delete Tag';
const multiple = '[Tag] Delete multiple Tags';
export const tagTypes: string[] = [deletion,multiple];
const reserved = new Set(['TODAY', 'EM_IMPORTANT', 'EM_URGENT', 'KANBAN_IN_PROGRESS']);

function regular(s: State, id: string) {
  requireValid(!reserved.has(id), 'UNSUPPORTED');
  const tag = s.tag.entities[id];
  requireValid(tag?.id === id && tag.taskIds, 'REFERENCE');
  return tag;
}

function checkTitle(s: State, title: string) {
  requireValid(title.trim() && title === title.trim() && title.length <= 500, 'INVALID_PARAMS');
  requireValid(
    !Object.values(s.tag.entities).some(
      (t) => t.title.trim().toLowerCase() === title.toLowerCase(),
    ),
    'CONFLICT',
  );
}

function change(
  actionType: string,
  entityId: string,
  opType: Change['opType'],
  actionPayload: object,
  entityType = 'TAG',
): Change {
  return {
    actionType,
    entityId,
    entityType,
    opType,
    payload: { actionPayload, entityChanges: [] },
  };
}

export function createTag(
  s: State,
  title: string,
  id: string,
  created: number,
  defaults: object,
): Change {
  checkTitle(s, title);
  requireValid(
    id &&
      id !== 'prototype' &&
      !reserved.has(id) &&
      !(id in s.tag.entities) &&
      Number.isSafeInteger(created) &&
      created >= 0,
    'INVALID_PARAMS',
  );
  return change('[Tag] Add Tag', id, 'CRT', {
    tag: { ...structuredClone(defaults), id, title, created, taskIds: [] },
  });
}

export function updateTag(s: State, id: string, title: string): Change {
  regular(s, id);
  checkTitle(s, title);
  return change('[Tag] Update Tag', id, 'UPD', { tag: { id, changes: { title } } });
}

// Reject even ambiguous references: tagSharedMetaReducer and ArchiveOperationHandler
// can also delete or rewrite records outside the active task list.
function references(value: unknown, ids: Set<string>): boolean {
  if (Array.isArray(value)) return value.some((v) => references(v, ids));
  if (!value || typeof value !== 'object') return typeof value==='string' && ids.has(value);
  return Object.entries(value).some(([k,v])=>ids.has(k) || references(v,ids));
}

function isolated(s: State, ids: Set<string>) {
  for (const id of ids) requireValid(regular(s,id).taskIds?.length===0,'UNSUPPORTED');
  requireValid(
    !Object.entries(s).some(
      ([key, value]) => key !== 'tag' && key !== 'menuTree' && references(value, ids),
    ),
    'UNSUPPORTED',
  );
}

export function deleteTag(s: State, id: string, title: string): Change {
  isolated(s,new Set([id]));
  requireValid(s.tag.entities[id].title === title, 'CONFLICT');
  return change(deletion, id, 'DEL', { id, tagDeleteWins: true });
}

export function applyTag(s: State, op: Parameters<typeof apply>[1], payload: unknown): State {
  requireValid(
    tagTypes.includes(op.actionType) && op.entityType === 'TAG' && op.opType === 'DEL',
    'UNSUPPORTED',
  );
  const key=z.string().min(1).max(255);
  const result = z
    .strictObject({
      actionPayload: op.actionType===multiple
        ? z.strictObject({ids:z.array(key).min(1).max(SUPER_SYNC_MAX_ENTITY_IDS_PER_OP)})
        : z.strictObject({ id:key, tagDeleteWins: z.literal(true) }),
      entityChanges: z.tuple([]),
    })
    .safeParse(payload);
  requireValid(result.success, 'DELTA');
  const a=result.data.actionPayload;
  const ids='ids' in a ? a.ids : [a.id];
  const selected=new Set(ids);
  requireValid(
    selected.size===ids.length && op.entityId===ids[0] && isDeepStrictEqual(op.entityIds ?? [op.entityId],ids),
    'REFERENCE',
  );
  isolated(s,selected);
  const entities={...s.tag.entities};
  const menu=s.menuTree ? readMenu(s,'t') : undefined;
  for (const id of ids) {
    delete entities[id];
    const item=menu?.nodes.get(id);
    if (item) {
      requireValid(item.node.k==='t','REFERENCE');
      item.siblings.splice(item.siblings.indexOf(item.node),1);
    }
  }
  const tag={...s.tag,ids:s.tag.ids.filter(k=>!selected.has(k)),entities};
  const root={ ...s, tasks: s.task, projects: s.project };
  const next=reduce(root,{type:op.actionType,...a});
  const expected={...root,tag,...(menu && typeof s.menuTree==='object' && {menuTree:{...s.menuTree,tagTree:menu.tree}})};
  requireValid(isDeepStrictEqual(next,expected) && !references(next.menuTree,selected),'REDUCER');
  return { ...s, tag: next.tag, menuTree: next.menuTree };
}

export function setTaskTag(s: State, taskId: string, tagId: string, assigned: boolean): Change {
  const tag = regular(s, tagId);
  const t = s.task.entities[taskId];
  requireValid(t?.id === taskId, 'NOT_FOUND');
  requireValid(!t.repeatCfgId && !t.issueId, 'UNSUPPORTED');
  requireValid(
    t.tagIds.includes(tagId) !== assigned && tag.taskIds?.includes(taskId) !== assigned,
    'CONFLICT',
  );
  const tagIds = assigned ? [...t.tagIds, tagId] : t.tagIds.filter((k) => k !== tagId);
  return change(
    '[Task Shared] updateTask',
    taskId,
    'UPD',
    { task: { id: taskId, changes: { tagIds } } },
    'TASK',
  );
}

export function reorderTags(s: State, ids: string[]): Change {
  return reorderMenu(s,'t',ids);
}
