import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { reduce } from '../vendor/reducers.js';
import { SUPER_SYNC_MAX_ENTITY_IDS_PER_OP as maxIds } from '../vendor/supersync-http-constants';
import { requireValid, validate, type apply, type State } from './state';

const shared = '[Task Shared] updateTasks';
const simple = '[Task] Update multiple Tasks (simple)';
const add = '[Task Shared] addTagToTask';
const remove = '[Task Shared] removeTagsForAllTasks';
const id = z.string().min(1).max(255).refine(
  (k) => k === k.trim() && !(k in Object.prototype) && !['null', 'undefined', 'prototype'].includes(k),
);
const tags = z.array(id).max(maxIds).refine((a) => new Set(a).size === a.length);
const ms = z.int().nonnegative();
const planner = z.looseObject({ days: z.record(z.iso.date(), z.array(id)) });
const changes = z.strictObject({
  title: z.string().refine((v) => v.trim().length > 0),
  notes: z.string(),
  priority: z.literal([1, 2, 3]).nullable(),
  modified: ms,
  timeEstimate: ms,
  isDone: z.literal(true),
  doneOn: ms,
  dueDay: z.iso.date(),
  tagIds: tags,
}).partial().refine((c) =>
  Object.keys(c).length > 0 && Object.values(c).every((v) => v !== undefined) &&
  // Neither bulk reducer nor the op converter supplies a missing completion stamp.
  (c.isDone === undefined) === (c.doneOn === undefined),
);
const updates = z.array(z.strictObject({ id, changes })).min(1).max(maxIds);
const shapes = {
  [shared]: z.strictObject({ tasks: updates }),
  [simple]: z.strictObject({ taskUpdates: updates, isIgnoreShortSyntax: z.boolean().optional() }),
  [add]: z.strictObject({ taskId: id, tagId: id }),
  [remove]: z.strictObject({ tagIdsToRemove: tags.min(1) }),
};
export const taskBulkTypes = Object.keys(shapes);
type Updates = z.infer<typeof updates>;
type Task = State['task']['entities'][string];
type Archive = NonNullable<State['archiveYoung']>;

function checkTags(s: State, ids: string[]) {
  for (const k of ids) {
    requireValid(!['TODAY', 'EM_IMPORTANT', 'EM_URGENT', 'KANBAN_IN_PROGRESS'].includes(k), 'UNSUPPORTED');
    const tag = s.tag.entities[k];
    requireValid(
      tag?.id === k && tag.taskIds && new Set(tag.taskIds).size === tag.taskIds.length &&
        tag.taskIds.every((t) => s.task.entities[t]?.id === t),
      'REFERENCE',
    );
  }
}

function checkMember(s: State, t: Task) {
  requireValid(
    s.project.entities[t.projectId]?.id === t.projectId &&
      new Set(t.tagIds).size === t.tagIds.length &&
      t.tagIds.every((k) => k !== 'TODAY' && s.tag.entities[k]?.id === k),
    'REFERENCE',
  );
  requireValid(!s.archiveYoung?.task.entities[t.id] && !s.archiveOld?.task.entities[t.id], 'ARCHIVE');
}

function checkPatch(s: State, t: Task, c: z.infer<typeof changes>, archived: boolean) {
  if (c.timeEstimate !== undefined || c.isDone !== undefined)
    requireValid(!t.parentId && t.subTaskIds?.length === 0, 'HIERARCHY');
  if (archived)
    requireValid(c.isDone === undefined && c.modified === undefined && c.dueDay === undefined, 'UNSUPPORTED');
  if (c.dueDay !== undefined)
    requireValid(t.dueWithTime == null && t.remindAt == null, 'REFERENCE');
  if (c.tagIds) {
    checkTags(s, c.tagIds);
    // updateMany does not maintain the inverse lists of active tasks.
    requireValid(archived || isDeepStrictEqual(new Set(c.tagIds), new Set(t.tagIds)), 'UNSUPPORTED');
  }
}

function run(root: object, action: object) {
  try {
    return reduce(root, action);
  } catch {
    throw Error('REDUCER');
  }
}

// TaskArchiveService._updateTasks runs individual CRUD updates in an isolated store.
function updateArchive(archive: Archive, rows: Updates): Archive {
  const expected = { ...archive.task, entities: { ...archive.task.entities } };
  let tasks = archive.task;
  for (const task of rows) {
    const before = Date.now();
    const root = { tasks, tag: { ids: [], entities: {} } };
    const result = run(root, { type: '[Task Shared] updateTask', task });
    const modified = result?.tasks?.entities?.[task.id]?.modified;
    requireValid(Number.isSafeInteger(modified) && modified >= before && modified <= Date.now(), 'REDUCER');
    expected.entities[task.id] = { ...tasks.entities[task.id], ...task.changes, modified };
    requireValid(isDeepStrictEqual(result, { ...root, tasks: expected }), 'REDUCER');
    tasks = result.tasks;
  }
  return { ...archive, task: tasks };
}

export const applyTaskBulk: typeof apply = (s, op, payload) => {
  const type = op.actionType;
  requireValid(
    Object.hasOwn(shapes, type) && op.opType === 'UPD' &&
      op.entityType === (type === remove ? 'TAG' : 'TASK'),
    'UNSUPPORTED',
  );
  const parsed = z.strictObject({
    actionPayload: shapes[type as keyof typeof shapes],
    entityChanges: z.tuple([]),
  }).safeParse(payload);
  requireValid(parsed.success, 'DELTA');
  const a = parsed.data.actionPayload;
  const keys = 'taskId' in a ? [a.taskId, a.tagId] : 'tagIdsToRemove' in a ? a.tagIdsToRemove :
    ('tasks' in a ? a.tasks : a.taskUpdates).map((u) => u.id);
  requireValid(
    new Set(keys).size === keys.length && keys[0] === op.entityId &&
      isDeepStrictEqual(op.entityIds === undefined ? [op.entityId] : op.entityIds, keys),
    'REFERENCE',
  );

  const root = { ...s, tasks: s.task, projects: s.project };
  const tasks = { ...s.task, entities: { ...s.task.entities } };
  const pending: Record<'archiveYoung' | 'archiveOld', Updates> = { archiveYoung: [], archiveOld: [] };
  let action: object = { ...a, type };
  if ('taskId' in a) {
    const t = tasks.entities[a.taskId];
    requireValid(t?.id === a.taskId, 'REFERENCE');
    checkMember(s, t);
    checkTags(s, [a.tagId]);
    tasks.entities[t.id] = { ...t, tagIds: [...new Set([...t.tagIds, a.tagId])] };
  } else if ('tagIdsToRemove' in a) {
    checkTags(s, a.tagIdsToRemove);
    const removed = new Set(a.tagIdsToRemove);
    const taskUpdates: Updates = [];
    for (const t of Object.values(s.task.entities)) {
      const tagIds = t.tagIds.filter((k) => !removed.has(k));
      if (tagIds.length !== t.tagIds.length) {
        checkMember(s, t);
        tasks.entities[t.id] = { ...t, tagIds };
        taskUpdates.push({ id: t.id, changes: { tagIds } });
      }
    }
    // The pinned bundle omits tagSharedMetaReducer. Feed its updateMany rows to the same adapter.
    action = { type: simple, taskUpdates };
  } else {
    validate(s);
    const shifted = new Set<string>();
    for (const row of 'tasks' in a ? a.tasks : a.taskUpdates) {
      const t = s.task.entities[row.id];
      if (t) {
        requireValid(t.id === row.id, 'REFERENCE');
        checkPatch(s, t, row.changes, false);
        if (row.changes.dueDay && row.changes.dueDay !== t.dueDay) shifted.add(t.id);
        tasks.entities[row.id] = { ...t, ...row.changes };
      } else {
        requireValid(type === shared && s.archiveYoung && s.archiveOld, 'REFERENCE');
        const key = s.archiveYoung.task.entities[row.id] ? 'archiveYoung' : 'archiveOld';
        const archived = s[key]!.task.entities[row.id];
        requireValid(archived?.id === row.id, 'REFERENCE');
        checkPatch(s, archived, row.changes, true);
        pending[key].push(row);
      }
    }
    // updateMany never moves a planner card; a day-boundary migration must not strand it.
    if (shifted.size) {
      const current = planner.safeParse(s.planner);
      requireValid(current.success, 'MISSING_SLICE');
      for (const [day, list] of Object.entries(current.data.days))
        requireValid(list.every((k) => !shifted.has(k) || tasks.entities[k].dueDay === day), 'REFERENCE');
    }
  }

  const result = run(root, { ...action, meta: { isRemote: true } });
  requireValid(isDeepStrictEqual(result, { ...root, tasks }), 'REDUCER');
  const next = { ...s, task: result.tasks };
  for (const key of ['archiveYoung', 'archiveOld'] as const)
    if (pending[key].length) next[key] = updateArchive(s[key]!, pending[key]);
  // Legacy tag actions leave stored order untouched. client.pull validates reciprocity at commit.
  return next;
};
