import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { getDbDateStr, getDbDateStrWithOffset, getStartOfNextDayDiffMs, reduce } from '../vendor/reducers.js';
import { wireLink } from './attachments';
import { requireValid, validate, type apply, type State } from './state';

const type = '[Task Shared] applyShortSyntax';
export const shortSyntaxTypes: string[] = [type];
const id = z.string().min(1).max(255).refine(
  (k) => k === k.trim() && !(k in Object.prototype) && !['null', 'undefined', 'prototype'].includes(k),
);
const ids = z.array(id).refine((v) => new Set(v).size === v.length);
const day = z.iso.date();
const ms = z.int().nonnegative();
const stamp = z.int().positive().refine((n) => day.safeParse(getDbDateStr(new Date(n))).success);
const planner = z.looseObject({ days: z.record(day, ids) });
const envelope = z.strictObject({
  actionPayload: z.strictObject({
    task: z.looseObject({ id, title: z.string(), projectId: id, tagIds: ids, subTaskIds: ids, modified: ms.optional() }),
    taskChanges: z.strictObject({
      title: z.string().refine((v) => v.trim().length > 0),
      priority: z.literal([1, 2, 3]),
      tagIds: ids,
      timeEstimate: ms,
      timeSpentOnDay: z.record(day, ms).refine((v) => Object.keys(v).length > 0),
      attachments: z.array(z.unknown()).min(1),
      dueWithTime: stamp,
      dueDay: z.null(),
      hasPlannedTime: z.literal(false),
      deadlineDay: day.nullable(),
      deadlineWithTime: stamp.nullable(),
    }).partial().refine((c) => Object.values(c).every((v) => v !== undefined)),
    targetProjectId: id.optional(),
    schedulingInfo: z.union([
      z.strictObject({ day, isAddToTop: z.boolean().optional() }),
      z.strictObject({
        dueWithTime: stamp, remindAt: stamp.nullish(), isMoveToBacklog: z.literal(false).optional(),
      }),
    ]).optional(),
    autoPlanToday: day.optional(),
    autoPlanStartOfNextDayDiffMs: ms.lt(86_400_000).multipleOf(60_000).optional(),
    isAddToBottom: z.boolean().optional(),
    isIndirectDateChange: z.boolean().optional(),
  }),
  entityChanges: z.tuple([]),
});
type Action = z.infer<typeof envelope>['actionPayload'];
type Task = State['task']['entities'][string];

// updateTask stamps modified on each device; JSON also omits cleared properties.
function comparable(task: object) {
  return Object.fromEntries(Object.entries(task).filter(([k, v]) => k !== 'modified' && v !== undefined));
}

function checkLinks(current: Task, attachments: unknown[]) {
  const parsed = z.array(wireLink).safeParse(attachments);
  requireValid(parsed.success && isDeepStrictEqual(parsed.data, attachments), 'UNSUPPORTED');
  const old = current.attachments;
  requireValid(
    Array.isArray(old) && old.length < attachments.length &&
      isDeepStrictEqual(attachments.slice(0, old.length), old) &&
      new Set(parsed.data.map((r) => r.id)).size === attachments.length &&
      new Set(parsed.data.map((r) => r.path)).size === attachments.length,
    'REFERENCE',
  );
}

function times(s: State, current: Task, changes: Action['taskChanges']) {
  const task = s.task.entities[current.id];
  const parent = current.parentId ? s.task.entities[current.parentId] : undefined;
  requireValid(!current.subTaskIds?.length, 'HIERARCHY');
  const patch = changes.timeSpentOnDay;
  if (patch) {
    const old = current.timeSpentOnDay;
    requireValid(old && current.timeSpent !== undefined, 'REFERENCE');
    const changed = Object.keys(patch).filter((d) => patch[d] !== old[d]);
    requireValid(changed.length <= 1, 'UNSUPPORTED');
    task.timeSpentOnDay = { ...old, ...patch };
    task.timeSpent = Object.values(task.timeSpentOnDay).reduce((n, v) => n + v, 0);
    requireValid(Number.isSafeInteger(task.timeSpent), 'RANGE');
    if (parent && task.timeSpent !== current.timeSpent) {
      requireValid(parent.timeSpentOnDay && parent.timeSpent !== undefined, 'REFERENCE');
      const date = changed[0];
      const delta = task.timeSpent - current.timeSpent;
      const value = (parent.timeSpentOnDay[date] ?? 0) + delta;
      const timeSpentOnDay = { ...parent.timeSpentOnDay, [date]: value };
      if (!value) delete timeSpentOnDay[date];
      s.task.entities[parent.id] = { ...parent, timeSpentOnDay, timeSpent: parent.timeSpent + delta };
    }
  }
  if (parent && changes.timeEstimate !== undefined) {
    let timeEstimate = 0;
    for (const k of parent.subTaskIds!) {
      const child = s.task.entities[k];
      requireValid(child.timeEstimate !== undefined && child.timeSpent !== undefined, 'REFERENCE');
      if (!child.isDone) timeEstimate += Math.max(0, child.timeEstimate - child.timeSpent);
    }
    requireValid(Number.isSafeInteger(timeEstimate), 'RANGE');
    s.task.entities[parent.id] = { ...s.task.entities[parent.id], timeEstimate };
  }
}

function insert(list: string[], key: string, bottom = false) {
  return bottom ? [...list, key] : [key, ...list];
}

function dates(s: State, current: Task, a: Action) {
  const { taskChanges: c, autoPlanToday: today, autoPlanStartOfNextDayDiffMs: offset, schedulingInfo: plan } = a;
  const key = current.id;
  const task = s.task.entities[key];
  const deadline = c.deadlineDay !== undefined || c.deadlineWithTime !== undefined;
  if (deadline) {
    requireValid(!!c.deadlineDay !== !!c.deadlineWithTime, 'DELTA');
    Object.assign(task, { deadlineDay: c.deadlineDay, deadlineWithTime: c.deadlineWithTime, deadlineRemindAt: undefined });
  }
  requireValid((today === undefined) === (offset === undefined), 'DELTA');
  if (c.dueWithTime !== undefined || c.dueDay !== undefined || c.hasPlannedTime !== undefined) {
    requireValid(plan && c.dueWithTime && c.dueDay === null && ('day' in plan
      ? c.hasPlannedTime === false && getDbDateStr(new Date(c.dueWithTime)) === plan.day
      : c.hasPlannedTime === undefined && c.dueWithTime === plan.dueWithTime), 'DELTA');
  }
  if (!today && !plan) return;
  const parsed = planner.safeParse(s.planner);
  requireValid(parsed.success, 'MISSING_SLICE');
  const { days } = parsed.data;
  const tag = s.tag.entities.TODAY;
  requireValid(tag?.id === 'TODAY' && s.tag.ids.includes('TODAY') && tag.taskIds &&
    new Set(tag.taskIds).size === tag.taskIds.length &&
    tag.taskIds.every((k) => s.task.entities[k]?.id === k), 'REFERENCE');
  let order = tag.taskIds;
  const removeCard = () => {
    for (const [d, list] of Object.entries(days)) days[d] = list.filter((k) => k !== key);
  };
  // Phase 4 sees the old schedule, before the explicit plan in phase 7.
  if (today && offset !== undefined) {
    const logical = (t: Task) => {
      if (t.dueWithTime == null) return t.dueDay;
      requireValid(stamp.safeParse(t.dueWithTime).success, 'RANGE');
      return getDbDateStrWithOffset(t.dueWithTime, offset);
    };
    requireValid((c.deadlineWithTime ? getDbDateStrWithOffset(c.deadlineWithTime, offset) : c.deadlineDay) === today, 'DELTA');
    const due = logical(current);
    const covered = current.parentId && (order.includes(current.parentId) || logical(s.task.entities[current.parentId]) === today);
    if (!current.isDone && !covered && (!due || due <= today)) {
      if (due !== today) {
        requireValid(current.dueWithTime != null || current.remindAt == null, 'REFERENCE');
        task.dueDay = today;
        if (current.dueWithTime != null) Object.assign(task, { dueWithTime: undefined, remindAt: undefined });
        removeCard();
      }
      if (!order.includes(key)) order = [key, ...order];
    }
  }
  let appState;
  if (plan) {
    // Unlike the deadline above, schedulingInfo uses the receiving SP's runtime day.
    const misc = s.globalConfig?.misc;
    const diff = getStartOfNextDayDiffMs(misc?.startOfNextDayTime, misc?.startOfNextDay);
    const todayStr = getDbDateStrWithOffset(Date.now(), diff);
    appState = { todayStr, startOfNextDayDiffMs: diff };
    if ('day' in plan) {
      requireValid(a.isAddToBottom === undefined || plan.isAddToTop === undefined ||
        a.isAddToBottom !== plan.isAddToTop, 'DELTA');
      Object.assign(task, { dueDay: plan.day, dueWithTime: undefined, remindAt: undefined });
      order = order.filter((k) => k !== key);
      removeCard();
      if (plan.day === todayStr) order = insert(order, key, !plan.isAddToTop);
      else {
        const list = days[plan.day] ?? [];
        requireValid(list.every((k) => s.task.entities[k]?.dueDay === plan.day), 'REFERENCE');
        days[plan.day] = insert(list, key, a.isAddToBottom);
      }
    } else {
      // SP does not remove a Planner card when assigning a time.
      requireValid(!Object.values(days).some((list) => list.includes(key)), 'UNSUPPORTED');
      task.dueWithTime = plan.dueWithTime;
      task.dueDay = undefined;
      if (plan.remindAt != null) task.remindAt = plan.remindAt;
      requireValid(task.remindAt == null || task.remindAt <= plan.dueWithTime, 'REFERENCE');
      if (getDbDateStrWithOffset(plan.dueWithTime, diff) !== todayStr)
        order = order.filter((k) => k !== key);
      else if (!order.includes(key)) order = insert(order, key, a.isAddToBottom);
    }
  }
  s.tag.entities.TODAY = { ...tag, taskIds: order };
  s.planner = parsed.data;
  return appState;
}

export const applyShortSyntax: typeof apply = (s, op, payload) => {
  const { actionType, entityType, entityId, entityIds, opType } = op;
  requireValid(actionType === type && entityType === 'TASK' && opType === 'UPD', 'UNSUPPORTED');
  const parsed = envelope.safeParse(payload);
  requireValid(parsed.success && isDeepStrictEqual(parsed.data, payload), 'DELTA');
  const a = parsed.data.actionPayload;
  const { task: copy, taskChanges: c, targetProjectId: target, isAddToBottom: bottom } = a;
  const key = copy.id;
  const current = s.task.entities[key];
  requireValid(entityId === key && (entityIds === undefined || isDeepStrictEqual(entityIds, [key])) &&
    current && s.task.ids.includes(key) && isDeepStrictEqual(comparable(current), comparable(copy)), 'REFERENCE');
  requireValid(Object.keys(c).length || target || a.schedulingInfo, 'DELTA');
  requireValid(!a.isIndirectDateChange || current.issueId, 'REFERENCE');
  requireValid(!current.issueId || !(c.attachments || c.priority || c.deadlineDay || c.deadlineWithTime), 'UNSUPPORTED');
  validate(s);
  if (c.attachments) checkLinks(current, c.attachments);
  const expected: State = {
    ...s,
    task: { ...s.task, entities: { ...s.task.entities, [key]: { ...current, ...c } } },
    project: { ...s.project, entities: { ...s.project.entities } },
    tag: { ...s.tag, entities: { ...s.tag.entities } },
  };
  if (target) {
    const from = s.project.entities[current.projectId];
    const to = s.project.entities[target];
    requireValid(target !== current.projectId && from.id === current.projectId && from.taskIds && from.backlogTaskIds &&
      to?.id === target && s.project.ids.includes(target) && to.taskIds && to.backlogTaskIds, 'REFERENCE');
    requireValid(!current.parentId && !from.isArchived && !to.isArchived && !to.isDone, 'UNSUPPORTED');
    for (const k of [key, ...copy.subTaskIds]) {
      const member = expected.task.entities[k];
      requireValid(!member.repeatCfgId && !member.issueId && !member.issueProviderId && !member.issueType, 'UNSUPPORTED');
      expected.task.entities[k] = { ...member, projectId: target };
    }
    expected.project.entities[from.id] = {
      ...from, taskIds: from.taskIds.filter((k) => k !== key), backlogTaskIds: from.backlogTaskIds.filter((k) => k !== key),
    };
    expected.project.entities[target] = { ...to, taskIds: insert(to.taskIds, key, bottom ?? true) };
  }
  if (c.tagIds) {
    const old = new Set(current.tagIds);
    const wanted = new Set(c.tagIds);
    for (const k of new Set([...old, ...wanted])) {
      requireValid(!['TODAY', 'EM_IMPORTANT', 'EM_URGENT', 'KANBAN_IN_PROGRESS'].includes(k), 'UNSUPPORTED');
      const tag = s.tag.entities[k];
      requireValid(tag?.id === k && s.tag.ids.includes(k) && tag.taskIds &&
        new Set(tag.taskIds).size === tag.taskIds.length, 'REFERENCE');
      if (old.has(k) === wanted.has(k)) continue;
      const taskIds = old.has(k) ? tag.taskIds.filter((v) => v !== key) : insert(tag.taskIds, key, bottom);
      expected.tag.entities[k] = { ...tag, taskIds };
    }
  }
  if (c.timeSpentOnDay || c.timeEstimate !== undefined) times(expected, current, c);
  const appState = dates(expected, current, a);
  validate(expected);
  const root = { ...s, tasks: s.task, projects: s.project, ...(appState && { appState }) };
  const meta = { entityType, entityId, entityIds, opType, isPersistent: true, isRemote: true };
  try {
    const next = reduce(structuredClone(root), { ...structuredClone(a), type, meta });
    requireValid(isDeepStrictEqual(next, {
      ...root, tasks: expected.task, projects: expected.project, tag: expected.tag,
      ...('planner' in expected && { planner: expected.planner }),
    }), 'REDUCER');
    return { ...s, task: next.tasks, project: next.projects, tag: next.tag,
      ...('planner' in s && { planner: next.planner }) };
  } catch {
    throw Error('REDUCER');
  }
};
