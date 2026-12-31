import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { DEFAULT_TASK, reduce } from '../vendor/reducers.js';
import { SUPER_SYNC_MAX_ENTITY_IDS_PER_OP } from '../vendor/supersync-http-constants';
import { requireValid, snapshot, validate, type apply } from './state';

const type = '[Task Shared] batchUpdateForProject';
export const projectBatchTypes: string[] = [type];

const id = z.string().min(1).max(255).refine(
  (k) => k === k.trim() && !(k in Object.prototype) && !['null', 'undefined', 'prototype'].includes(k),
);
const temporary = /^temp[-_]/;
const tempId = id.regex(temporary).min(6);
const taskId = id.refine((k) => !temporary.test(k));
const fields = z.strictObject({
  title: z.string().refine((v) => v.trim().length > 0),
  notes: z.string().optional(),
  timeEstimate: z.int().nonnegative().optional(),
});
const operation = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('create'),
    tempId,
    data: fields.extend({ isDone: z.literal(false).optional(), parentId: tempId.nullish() }),
  }),
  z.strictObject({
    type: z.literal('update'),
    taskId,
    updates: fields.partial().refine(
      (c) => Object.keys(c).length > 0 && Object.values(c).every((v) => v !== undefined),
    ),
  }),
  z.strictObject({
    type: z.literal('reorder'),
    taskIds: z.array(id).min(1).max(SUPER_SYNC_MAX_ENTITY_IDS_PER_OP),
  }),
]);
const envelope = z.strictObject({
  actionPayload: z.strictObject({
    projectId: id,
    operations: z.array(operation).min(1).max(50),
    createdTaskIds: z.record(tempId, taskId),
    createdTaskTimestamp: z.int().positive().optional(),
  }),
  entityChanges: z.tuple([]),
});

export const applyProjectBatch: typeof apply = (s, op, payload) => {
  const { entityType, entityId, entityIds, opType } = op;
  requireValid(op.actionType === type && entityType === 'PROJECT' && opType === 'BATCH', 'UNSUPPORTED');
  const parsed = envelope.safeParse(payload);
  // z.record can silently discard a "__proto__" key from the ID map.
  requireValid(parsed.success && isDeepStrictEqual(parsed.data, payload), 'DELTA');
  const a = parsed.data.actionPayload;
  const { projectId, createdTaskIds, createdTaskTimestamp } = a;
  requireValid(
    entityId === projectId && (entityIds === undefined || isDeepStrictEqual(entityIds, [projectId])),
    'REFERENCE',
  );
  requireValid(snapshot.safeParse(s).success, 'SNAPSHOT');
  validate(s);
  const project = s.project.entities[projectId];
  requireValid(
    projectId !== 'TODAY' && project?.id === projectId && project.taskIds && project.backlogTaskIds &&
      !project.isArchived && !project.isDone,
    'REFERENCE',
  );
  // SP rebuilds taskIds from ALL roots, but never removes them from the backlog.
  requireValid(!project.backlogTaskIds.length, 'UNSUPPORTED');
  for (const tag of Object.values(s.tag.entities))
    requireValid(tag.taskIds?.every((k) => s.task.entities[k]?.id === k), 'REFERENCE');

  const tasks = { ...s.task, ids: [...s.task.ids], entities: { ...s.task.entities } };
  const updated = new Set<string>();
  let order: string[] | undefined;
  let hasChildren = false;
  for (const row of a.operations) {
    if (row.type === 'update') {
      const current = s.task.entities[row.taskId];
      requireValid(current?.projectId === projectId && !updated.has(row.taskId), 'REFERENCE');
      if (row.updates.timeEstimate !== undefined)
        requireValid(!current.parentId && current.subTaskIds?.length === 0, 'HIERARCHY');
      updated.add(row.taskId);
      tasks.entities[row.taskId] = { ...current, ...row.updates };
    } else if (row.type === 'reorder') {
      requireValid(!order, 'DELTA');
      order = row.taskIds.map((k) => temporary.test(k) ? createdTaskIds[k] : k);
    } else {
      const key = createdTaskIds[row.tempId];
      requireValid(key && createdTaskTimestamp !== undefined, 'DELTA');
      requireValid(s.archiveYoung && s.archiveOld, 'MISSING_SLICE');
      requireValid(!tasks.entities[key] && !s.task.entities[row.tempId], 'REFERENCE');
      requireValid(!s.archiveYoung.task.entities[key] && !s.archiveOld.task.entities[key], 'ARCHIVE');
      const { title, notes = '', timeEstimate = 0, parentId: ref } = row.data;
      const parentId = ref ? createdTaskIds[ref] : undefined;
      if (ref) {
        hasChildren = true;
        requireValid(parentId && !s.task.entities[parentId], 'HIERARCHY');
        const parent = tasks.entities[parentId];
        requireValid(parent?.subTaskIds && !parent.parentId && !parent.timeEstimate && !timeEstimate, 'HIERARCHY');
        tasks.entities[parentId] = { ...parent, subTaskIds: [...parent.subTaskIds, key] };
      } else {
        // Only accept already parent-first batches: SP sorts creates before addMany.
        requireValid(!hasChildren, 'HIERARCHY');
      }
      tasks.ids.push(key);
      tasks.entities[key] = {
        ...structuredClone(DEFAULT_TASK), id: key, projectId, title, notes, timeEstimate, parentId,
        created: createdTaskTimestamp,
      };
    }
  }
  requireValid(Object.keys(createdTaskIds).length === tasks.ids.length - s.task.ids.length, 'DELTA');
  // Enumeration order, not task.ids or the previous project order, is the SP fallback.
  const roots = Object.values(tasks.entities)
    .filter((t) => t.projectId === projectId && !t.parentId).map((t) => t.id);
  if (order)
    requireValid(order.length === roots.length && isDeepStrictEqual(new Set(order), new Set(roots)), 'REFERENCE');
  const projects = {
    ...s.project,
    entities: { ...s.project.entities, [projectId]: { ...project, taskIds: order ?? roots } },
  };
  const before = { ...s, tasks: s.task, projects: s.project };
  const meta = { entityType, entityId, entityIds, opType, isPersistent: true, isRemote: true };
  try {
    const next = reduce(structuredClone(before), { ...a, type, meta });
    requireValid(isDeepStrictEqual(next, { ...before, tasks, projects }), 'REDUCER');
    const result = { ...s, task: next.tasks, project: next.projects };
    validate(result);
    return result;
  } catch {
    throw Error('REDUCER');
  }
};
