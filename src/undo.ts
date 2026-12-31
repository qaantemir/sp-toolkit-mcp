import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { getRepeatableTaskIdDay, getRepeatInstanceDay, reduce } from '../vendor/reducers.js';
import { SUPER_SYNC_MAX_ENTITY_IDS_PER_OP as maxIds } from '../vendor/supersync-http-constants';
import { requireValid, snapshot, validate, type apply, type State } from './state';

const undo = '[Task Shared] restoreDeletedTask';
export const undoTypes: string[] = [undo];
const id = z.string().min(1).max(255).refine(
  (k) => k === k.trim() && !(k in Object.prototype) && !['null', 'undefined', 'prototype'].includes(k),
);
const ids = z.array(id).refine((a) => new Set(a).size === a.length);
const day = z.iso.date();
const ms = z.int().nonnegative();
const stamp = ms.max(8_640_000_000_000_000);
const task = z.strictObject({
  id, projectId: id, title: z.string(), notes: z.string().optional(), tagIds: ids,
  parentId: id.optional(), subTaskIds: ids.max(maxIds - 1),
  created: stamp, modified: stamp.optional(), updated: stamp.optional(),
  isDone: z.boolean(), doneOn: stamp.optional(), wontDoOn: stamp.optional(),
  timeSpent: ms, timeEstimate: ms, timeSpentOnDay: z.record(day, ms),
  priority: z.literal([1, 2, 3, 'low', 'medium', 'high']).nullish(),
  _hideSubTasksMode: z.literal([1, 2]).optional(),
  dueDay: day.nullish(), dueWithTime: stamp.nullish(), remindAt: stamp.nullish(),
  deadlineDay: day.nullish(), deadlineWithTime: stamp.nullish(), deadlineRemindAt: stamp.nullish(),
  hasPlannedTime: z.boolean().optional(), repeatCfgId: id.optional(),
  attachments: z.array(z.looseObject({
    id: id.nullable(), type: z.enum(['LINK', 'FILE', 'IMG', 'COMMAND', 'NOTE']),
  })),
  issueType: z.literal('ICAL').optional(), issueProviderId: id.optional(), issueId: id.optional(),
  issueWasUpdated: z.boolean().optional(), issueLastUpdated: stamp.nullish(),
});
const family = task.extend({
  subTasks: z.array(task.extend({ subTaskIds: z.tuple([]), subTasks: z.tuple([]).optional() }))
    .max(maxIds - 1).optional(),
});
const action = z.strictObject({
  task: family,
  projectContext: z.strictObject({
    projectId: id, taskIdsForProject: ids, taskIdsForProjectBacklog: ids,
  }).optional(),
  parentContext: z.strictObject({ parentTaskId: id, subTaskIds: ids }).optional(),
  tagTaskIdMap: z.record(id, ids),
  deletedTaskEntities: z.record(id, family),
});
const envelope = z.strictObject({ actionPayload: action, entityChanges: z.tuple([]) });
const planner = z.object({ days: z.record(day, ids) });
const calendars = z.object({ entities: z.record(id, z.object({ issueProviderKey: z.string() })) });
const dismissals = z.record(id, ids);

// Only the positions of restored IDs come from the capture. Other rows may have moved or disappeared.
function merge(current: string[], captured: string[], restored: string[]) {
  const result = [...current];
  for (const k of restored) {
    const index = captured.indexOf(k);
    if (index >= 0 && !current.includes(k)) result.splice(index, 0, k);
  }
  return result;
}

function restoreChild(s: State, tasks: State['task'], a: z.infer<typeof action>) {
  const { task: t, parentContext: context } = a;
  requireValid(t.parentId && !t.subTaskIds.length && !a.projectContext &&
    context?.parentTaskId === t.parentId && context.subTaskIds.includes(t.id) &&
    !context.subTaskIds.includes(t.parentId), 'HIERARCHY');
  const parent = s.task.entities[t.parentId];
  requireValid(parent?.subTaskIds && !parent.parentId && parent.projectId === t.projectId, 'HIERARCHY');
  requireValid(!parent.repeatCfgId || s.taskRepeatCfg?.entities[parent.repeatCfgId], 'REFERENCE');
  requireValid(parent.timeSpentOnDay && parent.timeSpent !== undefined, 'MISSING_TIME');
  const subTaskIds = merge(parent.subTaskIds, context.subTaskIds, [t.id]);
  const timeSpentOnDay: Record<string, number> = {};
  let timeEstimate = 0;
  for (const k of subTaskIds) {
    const child = tasks.entities[k];
    requireValid(child.timeSpentOnDay && child.timeSpent !== undefined &&
      child.timeEstimate !== undefined && child.isDone !== undefined, 'MISSING_TIME');
    if (!child.isDone) timeEstimate += Math.max(0, child.timeEstimate - child.timeSpent);
    for (const [date, n] of Object.entries(child.timeSpentOnDay))
      if (n) timeSpentOnDay[date] = (timeSpentOnDay[date] ?? 0) + n;
  }
  // Undo only adds a child: moveParentTimeWithSubTasks keeps the larger of stored and new daily sums.
  for (const [date, n] of Object.entries(parent.timeSpentOnDay))
    if (n > (timeSpentOnDay[date] ?? 0)) timeSpentOnDay[date] = n;
  const timeSpent = Object.values(timeSpentOnDay).reduce((sum, n) => sum + n, 0);
  requireValid(Number.isSafeInteger(timeEstimate), 'RANGE');
  tasks.entities[parent.id] = { ...parent, subTaskIds, timeEstimate, timeSpentOnDay, timeSpent };
}

function checkFamily(s: State, a: z.infer<typeof action>) {
  const { task: t, deletedTaskEntities: rows } = a;
  const { subTasks = [], ...plain } = t;
  const keys = Object.keys(rows);
  requireValid(keys.length === 1 + subTasks.length &&
    (isDeepStrictEqual(rows[t.id], t) || isDeepStrictEqual(rows[t.id], plain)) &&
    isDeepStrictEqual(t.subTaskIds, subTasks.map((c) => c.id)) &&
    subTasks.every((c) => c.id !== t.id && c.parentId === t.id && c.projectId === t.projectId &&
      isDeepStrictEqual(rows[c.id], c)), 'HIERARCHY');
  requireValid(s.archiveYoung && s.archiveOld, 'MISSING_SLICE');
  const restored = new Set(keys);
  // This is an existing occurrence, not a new one: the rule cursor may already be past it.
  const repeat = t.repeatCfgId;
  const date = repeat && getRepeatableTaskIdDay(t.id, repeat);
  if (repeat) {
    const cfg = s.taskRepeatCfg?.entities[repeat];
    requireValid(!t.parentId && cfg && date && day.safeParse(date).success, 'REFERENCE');
    const skipped = z.array(day).optional().safeParse(cfg.deletedInstanceDates);
    requireValid(skipped.success && !skipped.data?.includes(date), 'CONFLICT');
  }
  for (const group of [s.task, s.archiveYoung.task, s.archiveOld.task]) {
    requireValid(keys.every((k) => !group.entities[k] && group.currentTaskId !== k), 'CONFLICT');
    for (const other of Object.values(group.entities)) {
      if (repeat && other.repeatCfgId === repeat)
        requireValid(stamp.safeParse(other.created).success &&
          getRepeatInstanceDay(other, repeat) !== date, 'CONFLICT');
      if (group !== s.task)
        requireValid(!(other.parentId && restored.has(other.parentId)) &&
          !other.subTaskIds?.some((k) => restored.has(k)), 'HIERARCHY');
    }
  }
  if (s.planner !== undefined) {
    const current = planner.safeParse(s.planner);
    requireValid(current.success, 'SNAPSHOT');
    for (const [date, list] of Object.entries(current.data.days))
      for (const k of list) requireValid(!restored.has(k) || rows[k].dueDay === date, 'REFERENCE');
  }
  for (const row of Object.values(rows)) {
    requireValid(row.tagIds.every((k) => k !== 'TODAY' && a.tagTaskIdMap[k]?.includes(row.id)) &&
      (row.remindAt == null || row.dueWithTime != null) &&
      (row.deadlineRemindAt == null || row.deadlineWithTime != null || row.deadlineDay), 'REFERENCE');
    const files = row.attachments.map((file) => file.id).filter((k) => k !== null);
    requireValid(new Set(files).size === files.length, 'REFERENCE');
    requireValid(!row.repeatCfgId || !row.parentId, 'UNSUPPORTED');
  }
  return keys;
}

function restoreCalendar(s: State, tasks: State['task'], rows: z.infer<typeof family>[]) {
  const linked = rows.filter((t) => t.issueType || t.issueId || t.issueProviderId);
  if (!linked.length) return;
  const providers = calendars.safeParse(s.issueProvider);
  const current = dismissals.optional().safeParse(s.task.dismissedCalendarAutoImportEventIdsByProvider);
  requireValid(providers.success && current.success, 'SNAPSHOT');
  for (const { issueType, issueProviderId: provider, issueId } of linked) {
    requireValid(provider && issueId && issueType &&
      providers.data.entities[provider]?.issueProviderKey === issueType, 'REFERENCE');
    const list = current.data?.[provider];
    if (!current.data || !list?.includes(issueId)) continue;
    if (list.length === 1) delete current.data[provider];
    else current.data[provider] = list.filter((k) => k !== issueId);
    tasks.dismissedCalendarAutoImportEventIdsByProvider = current.data;
  }
}

export const applyUndo: typeof apply = (s, op, payload) => {
  const { actionType: type, entityType, opType, entityId, entityIds } = op;
  requireValid(type === undo && entityType === 'TASK' && opType === 'UPD', 'UNSUPPORTED');
  const parsed = envelope.safeParse(payload);
  requireValid(parsed.success && isDeepStrictEqual(parsed.data, payload), 'DELTA');
  const a = parsed.data.actionPayload;
  const { task: t, projectContext: context, deletedTaskEntities: rows } = a;
  requireValid(entityId === t.id && (entityIds === undefined || isDeepStrictEqual(entityIds, [t.id])), 'REFERENCE');
  requireValid(snapshot.safeParse(s).success, 'SNAPSHOT');
  validate(s);
  const keys = checkFamily(s, a);
  const tasks: State['task'] = {
    ...s.task, ids: [...s.task.ids, ...keys], entities: { ...s.task.entities, ...rows },
  };
  restoreCalendar(s, tasks, Object.values(rows));
  const projects = { ...s.project, entities: { ...s.project.entities } };
  const p = projects.entities[t.projectId];
  requireValid(p?.taskIds && p.backlogTaskIds, 'REFERENCE');
  if (t.parentId) {
    restoreChild(s, tasks, a);
  } else {
    requireValid(!a.parentContext && context?.projectId === t.projectId, 'REFERENCE');
    const { taskIdsForProject: main, taskIdsForProjectBacklog: backlog } = context;
    const captured = new Set([...main, ...backlog]);
    requireValid(captured.size === main.length + backlog.length && captured.has(t.id) &&
      t.subTaskIds.every((k) => !captured.has(k)), 'REFERENCE');
    projects.entities[p.id] = backlog.includes(t.id)
      ? { ...p, backlogTaskIds: merge(p.backlogTaskIds, backlog, [t.id]) }
      : { ...p, taskIds: merge(p.taskIds, main, [t.id]) };
  }
  const tag = { ...s.tag, entities: { ...s.tag.entities } };
  for (const [k, captured] of Object.entries(a.tagTaskIdMap)) {
    const item = tag.entities[k];
    requireValid(item?.taskIds && keys.some((id) => captured.includes(id)), 'REFERENCE');
    tag.entities[k] = { ...item, taskIds: merge(item.taskIds, captured, keys) };
  }
  validate({ ...s, task: tasks, project: projects, tag });

  const root = { ...s, tasks: s.task, projects: s.project };
  const meta = { entityType, opType, entityId, entityIds, isPersistent: true, isRemote: true };
  try {
    const before = Date.now();
    const next = reduce(root, { ...a, type, meta });
    const after = Date.now();
    for (const k of keys) {
      const modified = next.tasks.entities[k].modified;
      requireValid(Number.isSafeInteger(modified) && modified >= before && modified <= after, 'REDUCER');
      tasks.entities[k] = { ...rows[k], modified };
    }
    requireValid(isDeepStrictEqual(next, { ...root, tasks, projects, tag }), 'REDUCER');
    return { ...s, task: next.tasks, project: next.projects, tag: next.tag };
  } catch {
    throw Error('REDUCER');
  }
};
