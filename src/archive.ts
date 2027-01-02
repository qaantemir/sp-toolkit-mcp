import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  ARCHIVE_TASK_YOUNG_TO_OLD_THRESHOLD,
  reduce,
  sortTimeTrackingAndTasksFromArchiveYoungToOld,
} from '../vendor/reducers.js';
import { SUPER_SYNC_MAX_ENTITY_IDS_PER_OP } from '../vendor/supersync-http-constants';
import type { Change } from './commands';
import { tracking } from './sessions';
import { requireValid, snapshot, validate, type State } from './state';

// SP 6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8: root-store/meta/task-shared.actions.ts
const move = '[Task Shared] moveToArchive';
const undo = '[Task Shared] restoreTask';
const flush = '[Archive] Flush Young to Old';
const compress = '[Archive] Compress Archive';
export const archiveTypes: string[] = [move, undo, flush, compress];
export type ArchiveMeta = {
  actionType: string;
  entityType: string;
  opType: string;
  entityId?: string;
  entityIds?: string[];
  timestamp?: number;
};

const empty = z.tuple([]);
const taskId = z
  .string()
  .max(255)
  .refine(
    (id) =>
      id.trim() &&
      id !== 'null' &&
      id !== 'undefined' &&
      id !== 'prototype' &&
      !Object.hasOwn(Object.prototype, id),
  );
const stamp = z.strictObject({ timestamp: z.int().positive() });
const operationTime = stamp.shape.timestamp.max(8_640_000_000_000_000);
const flushPayload = z.strictObject({ actionPayload: stamp, entityChanges: empty });
const compressPayload = flushPayload.extend({
  actionPayload: stamp.extend({ oneYearAgoTimestamp: z.int().positive() }),
});
const child = z.strictObject({
  id: taskId,
  parentId: taskId,
  projectId: z.string(),
  title: z.string(),
  created: z.int().nonnegative(),
  modified: z.int().nonnegative().optional(),
  isDone: z.boolean(),
  doneOn: z.int().positive().optional(),
  wontDoOn: z.int().positive().optional(),
  priority: z.literal([1, 2, 3, 'low', 'medium', 'high']).nullish(),
  _hideSubTasksMode: z.literal([1, 2]).optional(),
  tagIds: z.array(z.string()),
  subTaskIds: empty,
  subTasks: empty.optional(),
  attachments: empty,
  notes: z.string().optional(),
  timeSpent: z.int().nonnegative(),
  timeSpentOnDay: z.record(z.iso.date(), z.int().nonnegative()),
  timeEstimate: z.int().nonnegative(),
});
const children = z.array(child).max(SUPER_SYNC_MAX_ENTITY_IDS_PER_OP - 1);
const root = child.omit({ parentId: true }).extend({
  isDone: z.literal(true),
  doneOn: z.int().positive(),
  subTaskIds: z.array(taskId).max(SUPER_SYNC_MAX_ENTITY_IDS_PER_OP - 1),
  subTasks: children.optional(),
});
const tree = z.strictObject({ task: root, subTasks: children });
const envelope = z.strictObject({
  actionPayload: z.union([
    z.strictObject({ tasks: z.array(root.required({ subTasks: true })).min(1).max(20) }),
    tree.extend({
      task: root.extend({ dueDay: z.iso.date().optional() }),
      restoreToToday: z
        .strictObject({
          today: z.iso.date(),
          startOfNextDayDiffMs: z.int().nonnegative().lt(86_400_000).multipleOf(60_000),
        })
        .optional(),
    }),
  ]),
  entityChanges: empty,
});
const references = z.looseObject({
  planner: z.looseObject({ days: z.record(z.iso.date(), z.array(z.string())) }),
  section: z.looseObject({
    ids: z.array(z.string()),
    entities: z.record(z.string(), z.looseObject({ taskIds: z.array(z.string()) })),
  }),
});

type Task = State['task']['entities'][string];

// NgRx clears fields with undefined. JSON omits them on the wire and in cold snapshots.
function taskSnapshot(t: Task | undefined) {
  return t && Object.fromEntries(Object.entries(t).filter(([, value]) => value !== undefined));
}

// Archived trees are not covered by validate()'s active-task aggregate check.
function checkChildTime(parent: Task, subTasks: Task[]) {
  const sums = new Map<string, number>();
  for (const t of subTasks) {
    requireValid(t.timeSpentOnDay && t.timeSpent !== undefined, 'MISSING_TIME');
    for (const [day, ms] of Object.entries(t.timeSpentOnDay))
      sums.set(day, (sums.get(day) ?? 0) + ms);
  }
  for (const [day, ms] of sums) requireValid((parent.timeSpentOnDay?.[day] ?? 0) >= ms, 'RANGE');
}

function trackingCopy(raw: unknown) {
  const parsed = tracking.safeParse(raw);
  requireValid(parsed.success && isDeepStrictEqual(parsed.data, raw), 'UNSUPPORTED');
  return parsed.data;
}

export function archiveSessionDays(s: State) {
  const active = trackingCopy(s.timeTracking);
  return (['project','tag'] as const).flatMap(kind =>
    Object.keys(active[kind]).sort().flatMap(id =>
      Object.keys(active[kind][id]).sort().map(date => ({
        contextType: kind === 'project' ? 'PROJECT' : 'TAG', id, date,
      }))));
}

// SP keeps only the receiver's logical today, which moveToArchive does not transmit.
// Earliest possible receiver day: UTC−12, 23:59 day offset and 1 min server clock drift.
function moveTracking(current: unknown, archived: unknown, timestamp?: number) {
  const active = trackingCopy(current);
  const young = trackingCopy(archived);
  const clock = operationTime.safeParse(timestamp);
  let hasDays = false;
  for (const kind of ['project', 'tag'] as const) {
    for (const [id, days] of Object.entries(active[kind])) {
      const target = (young[kind][id] ??= {});
      for (const [day, entry] of Object.entries(days)) {
        const nextMidnightUtc = Date.parse(day) + 86_400_000;
        requireValid(
          clock.success &&
            nextMidnightUtc <= clock.data - 36 * 3_600_000 &&
            Object.values(entry).some((n) => n !== undefined),
          'UNSUPPORTED',
        );
        requireValid(!target[day] || isDeepStrictEqual(target[day], entry), 'CONFLICT');
        target[day] = entry;
        hasDays = true;
      }
      // sortTimeTrackingDataToArchiveYoung leaves even empty context maps in both tiers.
      active[kind][id] = {};
    }
  }
  return { active, young, hasDays };
}

function prepare(s: State, id: string, restore: boolean, timestamp?: number) {
  requireValid(taskId.safeParse(id).success, 'REFERENCE');
  requireValid(snapshot.safeParse(s).success, 'REFERENCE');
  validate(s);
  requireValid(s.archiveYoung && s.archiveOld, 'UNSUPPORTED');
  const key = restore && s.archiveOld.task.entities[id] ? 'archiveOld' : 'archiveYoung';
  const archive = s[key];
  requireValid(archive, 'REFERENCE');
  const source = restore ? archive.task : s.task;
  const stored = source.entities[id];
  requireValid(stored, 'NOT_FOUND');
  const parsed = tree.safeParse({
    task: taskSnapshot(stored),
    subTasks: stored.subTaskIds?.map((k) => taskSnapshot(source.entities[k])),
  });
  requireValid(parsed.success, 'UNSUPPORTED');
  const { task, subTasks } = parsed.data;
  const ids = new Set([id, ...task.subTaskIds]);
  const members = [task, ...subTasks];
  for (const t of subTasks)
    requireValid(t.parentId === id && t.projectId === task.projectId, 'HIERARCHY');
  if (restore) {
    checkChildTime(task, subTasks);
    if (task.subTaskIds.length && task.subTasks?.length)
      requireValid(
        task.subTasks.length === subTasks.length &&
          task.subTasks.every(
            (t, i) =>
              t.id === subTasks[i].id && t.parentId === id && t.projectId === task.projectId,
          ),
        'HIERARCHY',
      );
  }
  const project = s.project.entities[task.projectId];
  requireValid(
    project?.taskIds &&
      project.backlogTaskIds &&
      !project.isArchived &&
      !project.isDone &&
      (project.taskIds.includes(id) || project.backlogTaskIds.includes(id)) === !restore,
    'REFERENCE',
  );
  const tags = new Map<string, string[]>();
  for (const member of members) {
    for (const k of member.tagIds) {
      requireValid(
        !['TODAY', 'EM_IMPORTANT', 'EM_URGENT', 'KANBAN_IN_PROGRESS'].includes(k),
        'UNSUPPORTED',
      );
      const list = s.tag.entities[k]?.taskIds;
      requireValid(list && list.includes(member.id) === !restore, 'REFERENCE');
      if (!tags.has(k)) tags.set(k, []);
      tags.get(k)!.push(member.id);
    }
  }
  const refs = references.safeParse(s);
  requireValid(
    refs.success &&
      !Object.values(refs.data.planner.days).some((list) => list.some((k) => ids.has(k))) &&
      !Object.values(refs.data.section.entities).some((section) =>
        section.taskIds.some((k) => ids.has(k)),
      ) &&
      !s.tag.entities.TODAY?.taskIds?.some((k) => ids.has(k)),
    'UNSUPPORTED',
  );
  for (const group of [s.task, s.archiveYoung.task, s.archiveOld.task]) {
    requireValid(
      typeof group.currentTaskId !== 'string' || !ids.has(group.currentTaskId),
      'UNSUPPORTED',
    );
    requireValid(
      !Object.values(group.entities).some(
        (t) =>
          !ids.has(t.id) &&
          ((t.parentId && ids.has(t.parentId)) || t.subTaskIds?.some((k) => ids.has(k))),
      ),
      'HIERARCHY',
    );
  }
  if (!restore)
    requireValid(
      Object.values(s.tag.entities).every((tag) => tag.taskIds),
      'UNSUPPORTED',
    );
  const sessions = restore
    ? undefined
    : moveTracking(s.timeTracking, archive.timeTracking, timestamp);
  return { key, archive, task, subTasks, members, ids, tags, project, sessions };
}

export function makeArchive(
  s: State,
  id: string,
  restore: boolean,
  additionalIds: string[] = [],
): Change & { timestamp?: number } {
  const timestamp = Date.now();
  const roots = [id,...additionalIds];
  requireValid((!restore || !additionalIds.length) && roots.length <= 20 &&
    new Set(roots).size === roots.length, 'INVALID_PARAMS');
  const trees = roots.map(k => prepare(s,k,restore,timestamp));
  const { task, subTasks, sessions } = trees[0];
  const ids = [...roots,...trees.flatMap(t=>t.task.subTaskIds)];
  requireValid(restore || ids.length <= SUPER_SYNC_MAX_ENTITY_IDS_PER_OP, 'RESULT_LIMIT');
  requireValid(
    trees.every(({members}) => members.every((t) => !/^SP-TEST-/i.test(t.title.trim()))),
    'FORBIDDEN',
  );
  return {
    actionType: restore ? undo : move,
    entityId: id,
    ...(!restore && { entityIds: [...ids] }),
    // Local simulation precedes client.ts stamping the actual operation.
    ...(sessions?.hasDays && { timestamp }),
    entityType: 'TASK',
    opType: 'UPD',
    payload: {
      actionPayload: restore ? { task, subTasks } : { tasks: trees.map(t=>({...t.task,subTasks:t.subTasks})) },
      entityChanges: [],
    },
  };
}

// ArchiveCompressionService._compressArchiveData: the parent ALREADY includes child time.
function compressed(archive: NonNullable<State['archiveYoung']>, cutoff: number) {
  requireValid(
    Object.keys(archive.task).every(
      (k) => k === 'ids' || k === 'entities' || (k === 'currentTaskId' && archive.task[k] == null),
    ),
    'UNSUPPORTED',
  );
  const ids = archive.task.ids.filter((id) => !archive.task.entities[id].parentId);
  const entities: Record<string, Task> = {};
  const issueFields = [
    'issueWasUpdated',
    'issueLastUpdated',
    'issueAttachmentNr',
    'issuePoints',
    'issueTimeTracked',
  ];
  for (const id of ids) {
    const t = { ...archive.task.entities[id] };
    if (t.subTaskIds?.length) t.subTaskIds = [];
    if (Number(t.doneOn ?? 0) < cutoff) {
      if (t.notes) delete t.notes;
      if (t.issueProviderId || issueFields.some((k) => t[k] !== undefined)) {
        delete t.issueProviderId;
        for (const k of issueFields) delete t[k];
      }
    }
    entities[id] = t;
  }
  return { ...archive, task: { ids, entities } };
}

function applyBatch(s: State, op: ArchiveMeta, payload: unknown): State {
  requireValid(
    op.entityType === 'ALL' &&
      op.opType === 'BATCH' &&
      op.entityId === undefined &&
      (op.entityIds === undefined || isDeepStrictEqual(op.entityIds, [])),
    'REFERENCE',
  );
  const parsed = (op.actionType === flush ? flushPayload : compressPayload).safeParse(payload);
  requireValid(parsed.success, 'DELTA');
  const { archiveYoung, archiveOld } = s;
  requireValid(archiveYoung && archiveOld, 'MISSING_SLICE');
  requireValid(snapshot.safeParse(s).success, 'SNAPSHOT');
  validate(s);
  for (const archive of [archiveYoung, archiveOld]) {
    requireValid(tracking.safeParse(archive.timeTracking).success, 'UNSUPPORTED');
    for (const t of Object.values(archive.task.entities)) {
      requireValid(
        t.doneOn == null || z.int().nonnegative().safeParse(t.doneOn).success,
        'ARCHIVE',
      );
      if (t.parentId)
        requireValid(archive.task.entities[t.parentId]?.subTaskIds?.includes(t.id), 'HIERARCHY');
      if (t.subTaskIds?.length) {
        const subTasks = t.subTaskIds.map((k) => archive.task.entities[k]);
        requireValid(
          !t.parentId && subTasks.every((c) => c?.parentId === t.id && c.projectId === t.projectId),
          'HIERARCHY',
        );
        if (op.actionType === compress) {
          requireValid(t.timeSpentOnDay && t.timeSpent !== undefined, 'MISSING_TIME');
          checkChildTime(t, subTasks);
        }
      }
    }
  }
  const now = parsed.data.actionPayload.timestamp;
  if ('oneYearAgoTimestamp' in parsed.data.actionPayload) {
    const cutoff = parsed.data.actionPayload.oneYearAgoTimestamp;
    requireValid(typeof cutoff === 'number' && cutoff < now, 'DELTA');
    const next = {
      ...s,
      archiveYoung: compressed(archiveYoung, cutoff),
      archiveOld: compressed(archiveOld, cutoff),
    };
    validate(next);
    return next;
  }
  const sorted = sortTimeTrackingAndTasksFromArchiveYoungToOld({
    archiveYoung,
    archiveOld,
    threshold: ARCHIVE_TASK_YOUNG_TO_OLD_THRESHOLD,
    now,
  });
  const next = {
    ...s,
    archiveYoung: { ...sorted.archiveYoung, lastTimeTrackingFlush: now },
    archiveOld: { ...sorted.archiveOld, lastTimeTrackingFlush: now },
  };
  validate(next);
  return next;
}

export function applyArchive(s: State, op: ArchiveMeta, payload: unknown): State {
  if (op.actionType === flush || op.actionType === compress) return applyBatch(s, op, payload);
  const id = op.entityId;
  requireValid(
    id &&
      (op.actionType === move || op.actionType === undo) &&
      op.entityType === 'TASK' &&
      op.opType === 'UPD',
    'REFERENCE',
  );
  const restore = op.actionType === undo;
  const parsed = envelope.safeParse(payload);
  requireValid(parsed.success, 'DELTA');
  const a = parsed.data.actionPayload;
  if ('tasks' in a && a.tasks.length > 1) {
    // SP declares all roots before descendants. Never accept a truncated conflict footprint.
    const ids = [...a.tasks.map(t=>t.id),...a.tasks.flatMap(t=>t.subTaskIds)];
    requireValid(!restore && id === ids[0] && ids.length <= SUPER_SYNC_MAX_ENTITY_IDS_PER_OP &&
      new Set(ids).size === ids.length && isDeepStrictEqual(op.entityIds,ids), 'REFERENCE');
    let next = s;
    for (const t of a.tasks)
      next = applyArchive(next,{...op,entityId:t.id,entityIds:[t.id,...t.subTaskIds]},
        {actionPayload:{tasks:[t]},entityChanges:[]});
    const bulk = reduce({...s,tasks:s.task,projects:s.project},{type:move,...a});
    requireValid(isDeepStrictEqual(next.task,bulk.tasks),'REDUCER');
    return next;
  }
  const { key, archive, task, subTasks, project, tags, ids, sessions } = prepare(
    s,
    id,
    restore,
    op.timestamp,
  );
  requireValid(
    isDeepStrictEqual(op.entityIds === undefined ? [id] : op.entityIds, restore ? [id] : [...ids]),
    'REFERENCE',
  );
  const fromArchive = 'task' in a;
  requireValid(restore === fromArchive, 'DELTA');
  const today = fromArchive ? a.restoreToToday : undefined;
  const expected = restore
    ? { task: { ...task, ...(today && { dueDay: today.today }) }, subTasks, restoreToToday: today }
    : { tasks: [{ ...task, subTasks }] };
  // NgRx stamps modified locally. Check every other field and keep the sender's snapshots.
  const normalize = (value: unknown) =>
    JSON.parse(JSON.stringify(value, (k, v) => (k === 'modified' ? undefined : v)));
  requireValid(isDeepStrictEqual(normalize(a), normalize(expected)), 'DELTA');
  const archived = { ...archive.task, entities: { ...archive.task.entities } };
  let active: State['task'];
  if (fromArchive) {
    archived.ids = archived.ids.filter((k) => !ids.has(k));
    for (const k of ids) delete archived.entities[k];
    active = { ...s.task, ids: [...s.task.ids, ...ids], entities: { ...s.task.entities } };
    const opened: Task = { ...a.task, isDone: false };
    delete opened.doneOn;
    active.entities[id] = opened;
    for (const c of a.subTasks) active.entities[c.id] = c;
  } else {
    active = reduce({ ...s, tasks: s.task, projects: s.project }, { type: move, ...a }).tasks;
    requireValid(
      active.ids.length === s.task.ids.length - ids.size &&
        [...ids].every((k) => !active.entities[k]),
      'REDUCER',
    );
    // flattenTasks keeps the embedded snapshots and also stores each child independently.
    archived.ids = [...archived.ids, ...ids].sort();
    const [wire] = a.tasks;
    for (const member of [wire, ...wire.subTasks]) {
      const copy: Task = { ...member, subTasks: member.subTasks ?? [] };
      delete copy._hideSubTasksMode;
      if (!member.isDone) delete copy.doneOn;
      else copy.doneOn = member.doneOn ?? wire.doneOn;
      archived.entities[member.id] = copy;
    }
  }
  const updated = {
    ...project,
    taskIds: restore ? [...project.taskIds!, id] : project.taskIds!.filter((k) => k !== id),
    backlogTaskIds: project.backlogTaskIds!.filter((k) => k !== id),
  };
  const tag = { ...s.tag, entities: { ...s.tag.entities } };
  for (const [k, linked] of tags) {
    const t = tag.entities[k];
    tag.entities[k] = {
      ...t,
      taskIds: restore ? [...t.taskIds!, ...linked] : t.taskIds!.filter((key) => !ids.has(key)),
    };
  }
  const next: State = {
    ...s,
    task: active,
    ...(sessions && { timeTracking: sessions.active }),
    [key]: { ...archive, task: archived, ...(sessions && { timeTracking: sessions.young }) },
    tag,
    project: {
      ...s.project,
      entities: { ...s.project.entities, [project.id]: updated },
    },
  };
  if (today) {
    requireValid(tag.entities.TODAY?.taskIds, 'REFERENCE');
    const result = reduce(
      { ...next, tasks: next.task, projects: next.project },
      { type: undo, ...a },
    );
    requireValid(result.tag.entities.TODAY.taskIds[0] === id, 'REDUCER');
    next.tag = result.tag;
    next.planner = result.planner;
  }
  validate(next);
  return next;
}
