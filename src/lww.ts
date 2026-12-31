import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { convertOpToAction, reduce } from '../vendor/reducers.js';
import { requireValid, validate, type apply } from './state';
import { habitWinner } from './habits';

const id = z.string().min(1).max(255).refine(k => !(k in Object.prototype) && k !== 'prototype');
const title = z.string().refine(v => !!v.trim());
const ms = z.int().nonnegative();
const targets = {
  TASK: ['task', z.strictObject({
    title, notes: z.string(), priority: z.literal([1, 2, 3]).nullable(),
    _hideSubTasksMode: z.literal([1, 2]), timeEstimate: ms,
    tagIds: z.array(id).refine(ids => !ids.includes('TODAY') && new Set(ids).size === ids.length),
    isDone: z.boolean(), doneOn: ms.nullable(),
  }).partial()],
  NOTE: ['note', z.strictObject({
    content: z.string(), isLock: z.boolean(), isPinnedToToday: z.boolean(), projectId: id.nullable(),
  }).partial()],
  PROJECT: ['project', z.strictObject({ title, isHiddenFromMenu: z.boolean() }).partial()],
  TAG: ['tag', z.strictObject({ title }).partial()],
  TASK_REPEAT_CFG: ['taskRepeatCfg', z.strictObject({ title, isPaused: z.boolean() }).partial()],
  SIMPLE_COUNTER: ['simpleCounter', habitWinner],
} as const;
const envelope = z.strictObject({
  actionPayload: z.looseObject({ id, modified: ms.optional() }),
  entityChanges: z.tuple([]),
  lwwUpdateMode: z.enum(['patch', 'replace']),
  clearedFields: z.array(z.enum(['priority', '_hideSubTasksMode', 'doneOn'])).min(1).max(3).optional(),
});

// SP's conflict resolver sends either a field delta or a full winning record.
// For replacements compare every opaque field, including ones missing from the wire.
export const applyLww: typeof apply = (s, op, payload) => {
  requireValid(Object.hasOwn(targets, op.entityType), 'UNSUPPORTED');
  const [key, schema] = targets[op.entityType as keyof typeof targets];
  const parsed = envelope.safeParse(payload);
  requireValid(parsed.success && isDeepStrictEqual(parsed.data, payload), 'DELTA');
  const { actionPayload: row, lwwUpdateMode: mode, clearedFields } = parsed.data;
  const k = row.id;
  requireValid(op.actionType === `[${op.entityType}] LWW Update` && op.opType === 'UPD' &&
    op.entityId === k && isDeepStrictEqual(op.entityIds ?? [k], [k]), 'REFERENCE');
  const slice = s[key];
  const current = slice?.entities[k];
  requireValid(slice && current?.id === k && slice.ids.includes(k), 'REFERENCE');
  const clears = clearedFields ?? [];
  requireValid(!clearedFields || (key === 'task' && mode === 'patch' &&
    new Set(clears).size === clears.length && clears.every(f => !Object.hasOwn(row, f))), 'DELTA');
  const changes = Object.fromEntries(Object.entries(row).filter(([f, v]) =>
    f !== 'id' && f !== 'modified' && (mode === 'patch' || !isDeepStrictEqual(current[f], v))));
  requireValid(schema.safeParse(changes).success &&
    (mode === 'replace' || Object.keys(changes).length || clears.length), 'UNSUPPORTED');
  const expected: Record<string, unknown> = mode === 'patch' ? { ...current, ...row } : { ...row };
  for (const f of clears) expected[f] = undefined;
  if (mode === 'replace') {
    for (const [f, v] of Object.entries(current)) {
      if (v === undefined || f === 'modified' || Object.hasOwn(row, f)) continue;
      // SP preserves entity fields shadowed by the action envelope even for setOne.
      if (f === 'type' || f === 'meta') {
        expected[f] = v;
        continue;
      }
      requireValid(key === 'task' && ['priority', '_hideSubTasksMode', 'doneOn'].includes(f), 'UNSUPPORTED');
    }
  }
  if (key === 'task') {
    const t = s.task.entities[k];
    if ('tagIds' in changes) {
      for (const tag of [...t.tagIds, ...changes.tagIds as string[]])
        requireValid(s.tag.entities[tag]?.taskIds, 'REFERENCE');
    }
    if ('isDone' in changes || 'doneOn' in changes || 'timeEstimate' in changes ||
        expected.doneOn !== t.doneOn) {
      requireValid(!t.parentId && !t.subTaskIds?.length, 'HIERARCHY');
      requireValid(expected.isDone ? Number.isSafeInteger(expected.doneOn) : expected.doneOn == null ||
        expected.doneOn === t.doneOn, 'DELTA');
    }
  }
  if (key === 'note') {
    const project = expected.projectId;
    requireValid(project === null ? expected.isPinnedToToday :
      typeof project === 'string' && s.project.entities[project]?.noteIds, 'REFERENCE');
  }

  const root = { ...s, tasks: s.task, projects: s.project };
  const feature = key === 'task' ? 'tasks' : key === 'project' ? 'projects' : key;
  let result;
  const before = Date.now();
  try {
    result = reduce(root, convertOpToAction({ ...op, payload }));
  } catch {
    throw Error('REDUCER');
  }
  const modified = result[feature]?.entities[k]?.modified;
  requireValid(Number.isSafeInteger(modified) && modified >= before && modified <= Date.now(), 'REDUCER');
  expected.modified = modified;
  const updated: Record<string, unknown> = { ...slice, entities: { ...slice.entities, [k]: expected } };
  // Only the pinned note order and reciprocal lists can change outside this record.
  if (key === 'note' && !!current.isPinnedToToday !== !!expected.isPinnedToToday) {
    const list = s.note!.todayOrder;
    updated.todayOrder = expected.isPinnedToToday ? [k, ...list] : list.filter(id => id !== k);
  }
  const check = { ...root, [feature]: updated };
  if (key === 'task' && 'tagIds' in changes) {
    const old = new Set(s.task.entities[k].tagIds);
    const tags = new Set(changes.tagIds as string[]);
    const entities = { ...s.tag.entities };
    for (const id of new Set([...old, ...tags])) {
      if (old.has(id) === tags.has(id)) continue;
      const list = entities[id].taskIds!;
      entities[id] = { ...entities[id], taskIds: tags.has(id) ? [...list, k] : list.filter(x => x !== k) };
    }
    check.tag = { ...s.tag, entities };
  }
  if (key === 'note' && expected.projectId !== current.projectId) {
    const entities = { ...s.project.entities };
    for (const id of [current.projectId, expected.projectId]) {
      if (typeof id !== 'string') continue;
      const list = entities[id]?.noteIds;
      requireValid(list, 'REFERENCE');
      entities[id] = { ...entities[id], noteIds: id === expected.projectId ? [...list, k] : list.filter(x => x !== k) };
    }
    check.projects = { ...s.project, entities };
  }
  requireValid(isDeepStrictEqual(result, check), 'REDUCER');
  const next = { ...s, [key]: result[feature], project: result.projects, tag: result.tag };
  validate(next);
  return next;
};
