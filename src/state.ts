import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import { reduce, roundDurationVanilla } from '../vendor/reducers.js';
import { intervals } from './worklog';
import { applyTag, tagTypes } from './tags';
import { applyArchive, archiveTypes } from './archive';
import { applyRecurrence, recurrenceTypes, validateCompletionAnchor, validateCopiedInstance, validateInstance } from './recurrence';
import { applyRepeatBulk, repeatBulkTypes } from './repeat-bulk';
import { applyTaskBulk, taskBulkTypes } from './task-bulk';
import { applyProjectBatch, projectBatchTypes } from './project-batch';
import { applyShortSyntax, shortSyntaxTypes } from './short-syntax';
import { applyUndo, undoTypes } from './undo';
import { applyLww } from './lww';
import { applyHierarchy, hierarchyTypes } from './hierarchy';
import { applyOrdering, orderingTypes } from './ordering';
import { applyPlanning, planningTypes } from './planning';
import { applyPlannerTransfer, plannerTransferTypes } from './planner-transfer';
import { applyKeyboardOrder, isKeyboardOrder } from './keyboard-order';
import { applyHabit, habitTypes } from './habits';
import { applyProject, projectTypes } from './projects';
import { applyFolder, folderTypes, menu } from './menu';
import { applyBacklog, backlogTypes } from './backlog';
import { applyContextOrder, contextOrderTypes } from './context-order';
import { applyToday, isToday } from './today';
import { applySession, sessionTypes } from './sessions';
import { applySection, sectionTypes, validateSections } from './sections';
import { applyBoard, boardTypes } from './boards';
import { applyMetric, metricTypes, validateMetrics } from './metrics';
import { applySettings, configAction } from './settings';
import { applyAttachment, attachmentTypes } from './attachments';
import { applyIntegration, integrationTypes, validateIntegrations } from './integrations';

export function requireValid(value: unknown, code: string): asserts value {
  if (!value) throw Error(code);
}
const id = z
  .string()
  .min(1)
  .refine((k) => !Object.hasOwn(Object.prototype, k) && k !== 'prototype');
const ids = z.array(id).refine((a) => a.length === new Set(a).size);
const day = z.iso.date();
const ms = z.int().nonnegative();
const item = z.looseObject({ id, title: z.string() });
const task = item.extend({
  projectId: id,
  tagIds: ids,
  parentId: id.optional(),
  subTaskIds: ids.optional(),
  _hideSubTasksMode: z.literal([1, 2]).optional(),
  notes: z.string().optional(),
  isDone: z.boolean().optional(),
  timeEstimate: ms.optional(),
  timeSpent: ms.optional(),
  timeSpentOnDay: z.record(day, ms).optional(),
  dueDay: day.nullish(),
  dueWithTime: ms.nullish(),
  deadlineDay: day.nullish(),
  deadlineWithTime: ms.nullish(),
  remindAt: ms.nullish(),
  deadlineRemindAt: ms.nullish(),
  repeatCfgId: id.optional(),
});
const group = <T extends z.ZodType<{ id: string }>>(schema: T) =>
  z
    .looseObject({ ids, entities: z.record(id, schema) })
    .refine(
      ({ ids, entities }) =>
        ids.length === Object.keys(entities).length && ids.every((k) => entities[k]?.id === k),
    );
const archive = z.looseObject({ task: group(task) });
const project = item.extend({
  taskIds: ids.optional(),
  backlogTaskIds: ids.optional(),
  noteIds: ids.optional(),
});
const note = z.looseObject({ id, content: z.string(), projectId: id.nullable(),
  isPinnedToToday:z.boolean().optional(),isLock:z.boolean().optional() });
const counter = item.extend({ countOnDay: z.record(day, z.number().nonnegative()) });
export const snapshot = z.looseObject({
  globalConfig: z
    .looseObject({
      misc: z
        .looseObject({
          startOfNextDayTime: z.string().optional(),
          startOfNextDay: z.number().optional(),
        })
        .optional(),
    })
    .optional(),
  task: group(task),
  project: group(project),
  tag: group(item.extend({ taskIds: ids.optional() })),
  note: group(note).safeExtend({ todayOrder: ids }).optional(),
  taskRepeatCfg: group(z.looseObject({ id, title: z.string().nullable() })).optional(),
  simpleCounter: group(counter).optional(),
  archiveYoung: archive.optional(),
  archiveOld: archive.optional(),
});
export type State = z.infer<typeof snapshot>;

function validateTime(t: State['task']['entities'][string]) {
  if (!t.timeSpentOnDay) return;
  const total = Object.values(t.timeSpentOnDay).reduce((sum, n) => sum + n, 0);
  requireValid(
    Number.isSafeInteger(total) && (t.timeSpent === undefined || t.timeSpent === total),
    'RANGE',
  );
}

export function validate(s: State) {
  validateSections(s);
  validateMetrics(s);
  validateIntegrations(s);
  const tasks = s.task.entities;
  const listed = new Set<string>();
  for (const p of Object.values(s.project.entities)) {
    for (const k of p.noteIds ?? [])
      requireValid(s.note?.entities[k]?.projectId === p.id, 'REFERENCE');
    for (const k of [...(p.taskIds ?? []), ...(p.backlogTaskIds ?? [])]) {
      requireValid(
        !listed.has(k) && tasks[k]?.projectId === p.id && !tasks[k].parentId,
        'REFERENCE',
      );
      listed.add(k);
    }
  }
  const pinned=new Set(s.note?.todayOrder);
  for (const id of pinned) requireValid(s.note?.entities[id]?.isPinnedToToday,'REFERENCE');
  for (const n of Object.values(s.note?.entities ?? {})) {
    requireValid(pinned.has(n.id)===!!n.isPinnedToToday,'REFERENCE');
    if (n.projectId) {
      const p = s.project.entities[n.projectId];
      requireValid(p && (!p.noteIds || p.noteIds.includes(n.id)), 'REFERENCE');
    }
  }
  for (const t of Object.values(tasks)) {
    validateTime(t);
    const p = s.project.entities[t.projectId];
    requireValid(
      p && !(t.dueDay && t.dueWithTime != null) && !(t.deadlineDay && t.deadlineWithTime != null),
      'REFERENCE',
    );
    if (t.parentId) {
      const parent = tasks[t.parentId];
      requireValid(
        parent?.subTaskIds?.includes(t.id) && !parent.parentId && parent.projectId === p.id,
        'HIERARCHY',
      );
    } else if (p.taskIds && p.backlogTaskIds) requireValid(listed.has(t.id), 'REFERENCE');
    if (t.subTaskIds?.length) {
      const sums = new Map<string, number>();
      for (const k of t.subTaskIds) {
        requireValid(tasks[k]?.parentId === t.id, 'HIERARCHY');
        for (const [date, n] of Object.entries(tasks[k].timeSpentOnDay ?? {}))
          sums.set(date, (sums.get(date) ?? 0) + n);
      }
      // SP may preserve a parent's own time above the sum of its children.
      if (t.timeSpentOnDay)
        for (const [date, sum] of sums) requireValid((t.timeSpentOnDay[date] ?? 0) >= sum, 'RANGE');
    }
    for (const k of t.tagIds) {
      const tag = s.tag.entities[k];
      requireValid(
        tag && k !== 'TODAY' && (!tag.taskIds || tag.taskIds.includes(t.id)),
        'REFERENCE',
      );
    }
  }
  for (const tag of Object.values(s.tag.entities)) {
    if (tag.id !== 'TODAY')
      for (const k of tag.taskIds ?? [])
        requireValid(tasks[k]?.tagIds.includes(tag.id), 'REFERENCE');
  }
  const seen = new Set(s.task.ids);
  for (const group of [s.archiveYoung, s.archiveOld])
    for (const k of group?.task.ids ?? []) {
      requireValid(!seen.has(k), 'ARCHIVE');
      validateTime(group!.task.entities[k]);
      seen.add(k);
    }
}

const create = z.looseObject({
  task: task.extend({ subTaskIds: z.tuple([]), timeSpentOnDay: z.record(day, ms) }),
  isAddToBottom: z.boolean(),
  isAddToBacklog: z.boolean(),
});
const subtask = z.looseObject({
  task: create.shape.task.extend({ timeEstimate: ms, timeSpent: ms }),
  parentId: id,
  isIgnoreParentTimes: z.boolean().optional(),
});
const update = z.looseObject({
  task: z.strictObject({
    id,
    changes: z.strictObject({
      title: z.string().optional(),
      tagIds: ids.optional(),
      notes: z.string().optional(),
      isDone: z.boolean().optional(),
      timeEstimate: ms.optional(),
      timeSpentOnDay: z.record(day, ms).optional(),
      priority: z.literal([1, 2, 3]).nullable().optional(),
      modified: ms.optional(),
      doneOn: ms.nullish(),
    }),
  }),
});
const ui = z.union([
  z.strictObject({
    task: z.strictObject({
      id,
      changes: z.strictObject({
        _hideSubTasksMode: z.literal([1, 2]),
      }),
    }),
  }),
  z.strictObject({
    task: z.strictObject({ id, changes: z.strictObject({}) }),
    clearedFields: z.tuple([z.literal('_hideSubTasksMode')]),
  }),
]);
type Meta = {
  timestamp?: number;
  opType: string;
  entityType: string;
  entityId?: string;
  entityIds?: string[];
  actionType: string;
};
const rename = z.strictObject({ id, changes: z.strictObject({ title: z.string() }) });
const byId = z.strictObject({ id });
const scheduling = z.strictObject({
  task,
  dueWithTime: ms,
  remindAt: ms.optional(),
  isMoveToBacklog: z.boolean(),
  isSkipAutoRemoveFromToday: z.boolean().optional(),
  isIndirectDateChange: z.boolean().optional(),
});
const deadline = z.strictObject({
  taskId: id,
  isSkipSnack: z.boolean().optional(),
  isIndirectDateChange: z.boolean().optional(),
});
const taskOperations = {
  '[Task Shared] moveToOtherProject': z.strictObject({ task, targetProjectId: id }),
  '[Task Shared] scheduleTaskWithTime': scheduling,
  '[Task Shared] reScheduleTaskWithTime': scheduling,
  '[Task Shared] unscheduleTask': byId.extend({
    isSkipToast: z.boolean().optional(),
    isLeaveInToday: z.boolean().optional(),
    today: day.optional(),
    isIndirectDateChange: z.boolean().optional(),
  }),
  '[Task Shared] setDeadline': deadline
    .extend({
      deadlineDay: day.optional(),
      deadlineWithTime: ms.optional(),
      deadlineRemindAt: ms.optional(),
      autoPlanToday: day,
      autoPlanStartOfNextDayDiffMs: ms,
    })
    .refine((a) => Boolean(a.deadlineDay) !== (a.deadlineWithTime !== undefined)),
  '[Task Shared] removeDeadline': deadline,
  '[Task Shared] planTasksForToday': z.strictObject({
    taskIds: ids,
    today: day,
    startOfNextDayDiffMs: ms,
    parentTaskMap: z.record(id, id).optional(),
    isShowSnack: z.boolean().optional(),
    isClearScheduledTime: z.boolean().optional(),
  }),
  '[Task Shared] removeTasksFromTodayTag': z.strictObject({ taskIds: ids }),
};
const secondary = {
  '[TaskRepeatCfg] Update TaskRepeatCfg': [
    'TASK_REPEAT_CFG',
    'UPD',
    'taskRepeatCfg',
    z.strictObject({
      taskRepeatCfg: z.strictObject({
        id,
        changes: z.strictObject({
          isPaused: z.boolean().optional(),
          repeatEvery: z.int().positive().optional(),
          resumeOnDay: day.optional(),
          deletedInstanceDates: z
            .array(day)
            .refine((a) => new Set(a).size === a.length)
            .optional(),
          lastTaskCreationDay: day.optional(),
          startDate: day.optional(),
          lastTaskCreation: ms.optional(),
          title: z.string().optional(),
        }),
      }),
      isAskToUpdateAllTaskInstances: z.boolean().optional(),
    }),
  ],
  '[Project] Add Project': [
    'PROJECT',
    'CRT',
    'project',
    z.strictObject({
      project: project.extend({ taskIds: ids, backlogTaskIds: ids, noteIds: ids }),
    }),
  ],
  '[Project] Update Project': [
    'PROJECT',
    'UPD',
    'project',
    z.strictObject({ project: rename, isSkipSnack: z.boolean().optional() }),
  ],
  '[Project] Archive Project': ['PROJECT', 'UPD', 'project', byId],
  '[Project] Toggle hide from menu': ['PROJECT', 'UPD', 'project', byId],
  '[Project] Unarchive Project': ['PROJECT', 'UPD', 'project', byId],
  '[Project] Complete Project': ['PROJECT', 'UPD', 'project', byId.extend({ doneOn: ms })],
  '[Project] Reopen Project': ['PROJECT', 'UPD', 'project', byId],
  '[Tag] Add Tag': ['TAG', 'CRT', 'tag', z.strictObject({ tag: item.extend({ taskIds: ids }) })],
  '[Tag] Update Tag': [
    'TAG',
    'UPD',
    'tag',
    z.strictObject({
      tag: z.union([
        rename,
        z.strictObject({ id: z.literal('TODAY'), changes: z.strictObject({ taskIds: ids }) }),
      ]),
      isSkipSnack: z.boolean().optional(),
    }),
  ],
  '[Note] Add Note': [
    'NOTE',
    'CRT',
    'note',
    z.strictObject({ note, isPreventFocus: z.boolean().optional() }),
  ],
  '[Note] Move to other project': [
    'NOTE',
    'UPD',
    'note',
    z.strictObject({ note, targetProjectId: id }),
  ],
  '[Note] Delete Note': [
    'NOTE',
    'DEL',
    'note',
    z.strictObject({
      id,
      projectId: id.nullable(),
      isPinnedToToday: z.boolean(),
      note: note.optional(),
    }),
  ],
} as const;
function reduceState(s: State, action: object): State {
  try {
    const next = reduce({ ...s, tasks: s.task, projects: s.project }, action);
    return {
      ...s,
      task: next.tasks,
      project: next.projects,
      tag: next.tag,
      planner: next.planner,
      note: next.note,
      menuTree: next.menuTree,
      simpleCounter: next.simpleCounter,
      section: next.section,
      taskRepeatCfg: next.taskRepeatCfg,
    };
  } catch {
    throw Error('REDUCER');
  }
}
const spent = z.strictObject({ taskId: id, date: day, duration: z.int() });
const timeEnvelope = z.strictObject({
  actionPayload: spent,
  entityChanges: z
    .array(
      z.strictObject({
        entityType: z.literal('TASK'),
        entityId: id,
        opType: z.literal('UPD'),
        changes: spent,
      }),
    )
    .max(1),
});
const repeatEnvelope = z.strictObject({
  actionPayload: z.strictObject({
    taskId: id,
    taskRepeatCfg: z.looseObject({
      id,
      title: z.string().nullable(),
      projectId: id.nullable(),
      tagIds: ids,
      isPaused: z.boolean(),
      repeatEvery: z.int().positive(),
      repeatCycle: z.string(),
    }),
    startTime: z.string().optional(),
    remindAt: z.string().optional(),
  }),
  entityChanges: z.tuple([]),
});
const copiedRule = repeatEnvelope.extend({
  actionPayload: z.strictObject({
    taskRepeatCfg: repeatEnvelope.shape.actionPayload.shape.taskRepeatCfg.extend({
      projectId: id, lastTaskCreation: ms, lastTaskCreationDay: day,
    }),
  }),
});
const copiedInstance = z.strictObject({
  actionPayload: z.strictObject({
    task: z.strictObject({
      id, changes: z.strictObject({ repeatCfgId: id, created: ms.max(8_640_000_000_000_000) }),
    }),
  }),
  entityChanges: z.tuple([]),
});
export function apply(s: State, op: Meta, payload: unknown): State {
  const type = op.actionType;
  if (type.endsWith('] LWW Update')) return applyLww(s, op, payload);
  if (folderTypes.includes(type)) return applyFolder(s,op,payload);
  if (backlogTypes.includes(type)) return applyBacklog(s,op,payload);
  if (contextOrderTypes.includes(type)) return applyContextOrder(s,op,payload);
  if (isToday(op)) return applyToday(s,op,payload);
  if (type===configAction) return applySettings(s,op,payload);
  if (attachmentTypes.includes(type)) return applyAttachment(s,op,payload);
  if (integrationTypes.includes(type)) return applyIntegration(s,op,payload);
  if (sectionTypes.includes(type)) return applySection(s, op, payload);
  if (boardTypes.includes(type)) return applyBoard(s, op, payload);
  if (metricTypes.includes(type)) return applyMetric(s, op, payload);
  if (sessionTypes.includes(type)) return applySession(s, op, payload);
  if (hierarchyTypes.includes(type)) return applyHierarchy(s, op, payload);
  if (orderingTypes.includes(type)) return applyOrdering(s, op, payload);
  if (isKeyboardOrder(type, payload)) return applyKeyboardOrder(s, op, payload);
  if (plannerTransferTypes.includes(type)) return applyPlannerTransfer(s, op, payload);
  if (planningTypes.includes(type)) return applyPlanning(s, op, payload);
  if (habitTypes.includes(type)) return applyHabit(s, op, payload);
  if (projectTypes.includes(type)) return applyProject(s, op, payload);
  if (tagTypes.includes(type)) return applyTag(s, op, payload);
  if (archiveTypes.includes(type)) return applyArchive(s, op, payload);
  if (recurrenceTypes.includes(type)) return applyRecurrence(s, op, payload);
  if (repeatBulkTypes.includes(type)) return applyRepeatBulk(s, op, payload);
  if (taskBulkTypes.includes(type)) return applyTaskBulk(s, op, payload);
  if (projectBatchTypes.includes(type)) return applyProjectBatch(s, op, payload);
  if (shortSyntaxTypes.includes(type)) return applyShortSyntax(s, op, payload);
  if (undoTypes.includes(type)) return applyUndo(s, op, payload);
  if (type === '[Task Shared] deleteTasks') {
    const result = z.strictObject({
      actionPayload: z.strictObject({
        taskIds: ids,
        tasks: z.array(task).optional(),
      }),
      entityChanges: z.tuple([]),
    }).safeParse(payload);
    requireValid(result.success, 'DELTA');
    const { taskIds, tasks } = result.data.actionPayload;
    const selected = new Set(taskIds);
    requireValid(
      op.entityType === 'TASK' && op.opType === 'DEL' && taskIds.length &&
      op.entityId === taskIds[0] && isDeepStrictEqual(op.entityIds ?? [op.entityId], taskIds) &&
      (!tasks || tasks.length === taskIds.length), 'REFERENCE',
    );
    for (const [i, id] of taskIds.entries()) {
      const current = s.task.entities[id];
      requireValid(current && current.subTaskIds &&
        current.subTaskIds.every(k => selected.has(k)) &&
        (!current.parentId || selected.has(current.parentId)), 'REFERENCE');
      const copy = tasks?.[i];
      if (copy) requireValid(copy.id === id && copy.projectId === current.projectId &&
        copy.parentId === current.parentId && isDeepStrictEqual(copy.subTaskIds, current.subTaskIds), 'REFERENCE');
      requireValid(!current.repeatCfgId && !current.issueId && !current.issueProviderId &&
        !current.dueDay && !current.dueWithTime && !current.remindAt && !current.deadlineDay &&
        !current.deadlineWithTime && !current.tagIds.length, 'UNSUPPORTED');
    }
    const next = reduceState(s, { type, ...result.data.actionPayload });
    requireValid(taskIds.every(k => !next.task.entities[k]) &&
      isDeepStrictEqual(next.task.ids, s.task.ids.filter(k => !selected.has(k))), 'REDUCER');
    return next;
  }
  if (type === '[Task Shared] deleteTask') {
    const result = z
      .strictObject({
        actionPayload: z.strictObject({
          task: task.extend({
            subTaskIds: ids,
            subTasks: z.array(task),
          }),
        }),
        entityChanges: z.tuple([]),
      })
      .safeParse(payload);
    requireValid(result.success, 'DELTA');
    const t = result.data.actionPayload.task;
    const current = s.task.entities[t.id];
    requireValid(
      op.entityType === 'TASK' &&
        op.opType === 'DEL' &&
        op.entityId === t.id &&
        (!op.entityIds || (op.entityIds.length === 1 && op.entityIds[0] === t.id)) &&
        current &&
        current.projectId === t.projectId &&
        JSON.stringify(current.subTaskIds) === JSON.stringify(t.subTaskIds) &&
        t.subTasks.length === t.subTaskIds.length &&
        t.subTasks.every((child,i) => child.id === t.subTaskIds[i] &&
          child.parentId === t.id && child.projectId === t.projectId &&
          s.task.entities[child.id]?.parentId === t.id),
      'REFERENCE',
    );
    for (const item of [current, t, ...t.subTasks, ...t.subTaskIds.map(id => s.task.entities[id])])
      requireValid(
        (item.id === t.id ? !item.parentId : !item.subTaskIds?.length) &&
          !item.repeatCfgId &&
          !item.issueId &&
          !item.dueDay &&
          !item.dueWithTime &&
          !item.remindAt &&
          !item.deadlineDay &&
          !item.deadlineWithTime &&
          !item.tagIds.length,
        'UNSUPPORTED',
      );
    const next = reduceState(s, { type, task: t });
    requireValid(
      [t.id, ...t.subTaskIds].every(k => !next.task.entities[k]) &&
        next.task.ids.length === s.task.ids.length - 1 - t.subTaskIds.length,
      'REDUCER',
    );
    return next;
  }
  if (type === '[Task] RoundTimeSpentForDay') {
    const result = z.strictObject({
      actionPayload: z.strictObject({
        day, taskIds: ids, roundTo: intervals, isRoundUp: z.boolean(), projectId: id.nullish(),
      }),
      entityChanges: z.tuple([]),
    }).safeParse(payload);
    requireValid(result.success, 'DELTA');
    const a = result.data.actionPayload;
    requireValid(op.entityType === 'TASK' && op.opType === 'UPD' && a.taskIds.length &&
      op.entityId === a.taskIds[0] && isDeepStrictEqual(op.entityIds ?? [op.entityId], a.taskIds), 'REFERENCE');
    for (const k of a.taskIds) requireValid(s.task.entities[k]?.subTaskIds, 'REFERENCE');
    const next = reduceState(s, { ...a, type });
    for (const k of a.taskIds) {
      const t = s.task.entities[k];
      if (t.subTaskIds?.length || (a.projectId !== undefined && t.projectId !== a.projectId)) continue;
      const rounded = roundDurationVanilla(t.timeSpentOnDay?.[a.day] ?? 0, a.roundTo, a.isRoundUp);
      requireValid(isDeepStrictEqual(next.task.entities[k].timeSpentOnDay,
        { ...t.timeSpentOnDay, [a.day]: rounded }), 'REDUCER');
      validateTime(next.task.entities[k]);
    }
    return next;
  }
  if (type === '[TimeTracking] Sync time spent' || type === '[Task] Remove time spent') {
    const removing = type === '[Task] Remove time spent';
    const result = removing
      ? z
          .strictObject({
            actionPayload: z.strictObject({ id, date: day, duration: z.int().positive() }),
            entityChanges: z.tuple([]),
          })
          .safeParse(payload)
      : timeEnvelope.safeParse(payload);
    requireValid(result.success, 'DELTA');
    const {
      actionPayload: wire,
      entityChanges: [change],
    } = result.data;
    const a = 'id' in wire ? { taskId: wire.id, date: wire.date, duration: -wire.duration } : wire;
    requireValid(removing || a.duration >= 0, 'RANGE');
    requireValid(
      op.entityType === 'TASK' &&
        op.opType === 'UPD' &&
        op.entityId === a.taskId &&
        (!op.entityIds || (op.entityIds.length === 1 && op.entityIds[0] === a.taskId)),
      'REFERENCE',
    );
    requireValid(
      !change ||
        (change.entityId === a.taskId &&
          change.changes.taskId === a.taskId &&
          change.changes.duration === a.duration &&
          change.changes.date === a.date),
      'DELTA',
    );
    const task = s.task.entities[a.taskId];
    requireValid(task?.timeSpentOnDay && !task.subTaskIds?.length, 'REFERENCE');
    const expected = (task.timeSpentOnDay[a.date] ?? 0) + a.duration;
    requireValid(Number.isSafeInteger(expected) && expected >= 0, 'RANGE');
    const next = reduceState(s, { ...wire, type, meta: { isRemote: true } });
    const updated = next.task.entities[a.taskId];
    requireValid(
      (updated.timeSpentOnDay?.[a.date] ?? 0) === expected &&
        updated.timeSpent ===
          Object.values(updated.timeSpentOnDay ?? {}).reduce((n, v) => n + v, 0),
      'REDUCER',
    );
    return next;
  }
  // ProjectService adds persistence metadata at dispatch, not in the upsert creator.
  if (type === '[TaskRepeatCfg] Upsert TaskRepeatCfg') {
    const parsed = copiedRule.safeParse(payload);
    requireValid(parsed.success, 'DELTA');
    const cfg = parsed.data.actionPayload.taskRepeatCfg;
    const group = s.taskRepeatCfg;
    const p = s.project.entities[cfg.projectId];
    requireValid(op.entityType === 'TASK_REPEAT_CFG' && op.opType === 'CRT' &&
      op.entityId === cfg.id && isDeepStrictEqual(op.entityIds ?? [op.entityId], [cfg.id]) &&
      p && !p.isArchived && !p.isDone && cfg.tagIds.every(k => s.tag.entities[k]) &&
      group && !group.entities[cfg.id] && s.archiveYoung && s.archiveOld &&
      [s.task,s.archiveYoung.task,s.archiveOld.task].every(slice =>
        slice.ids.every(k => slice.entities[k].repeatCfgId !== cfg.id)), 'REFERENCE');
    const next = reduceState(s, { type, taskRepeatCfg: cfg });
    requireValid(isDeepStrictEqual(next.taskRepeatCfg, {
      ...group, ids: [...group.ids,cfg.id], entities: {...group.entities,[cfg.id]:cfg},
    }), 'REDUCER');
    return next;
  }
  if (type === '[TaskRepeatCfg][Task] Add TaskRepeatCfg to Task') {
    const result = repeatEnvelope.safeParse(payload);
    requireValid(result.success, 'DELTA');
    const a = result.data.actionPayload;
    const cfg = a.taskRepeatCfg;
    const t = s.task.entities[a.taskId];
    requireValid(
      op.opType === 'CRT' &&
        op.entityType === 'TASK_REPEAT_CFG' &&
        op.entityId === cfg.id &&
        (!op.entityIds || (op.entityIds.length === 1 && op.entityIds[0] === cfg.id)) &&
        t &&
        !t.repeatCfgId &&
        s.taskRepeatCfg &&
        !s.taskRepeatCfg.entities[cfg.id] &&
        (!cfg.projectId || s.project.entities[cfg.projectId]) &&
        cfg.tagIds.every((k) => s.tag.entities[k]),
      'REFERENCE',
    );
    const next = reduceState(s, { ...a, type });
    requireValid(
      next.task.entities[t.id].repeatCfgId === cfg.id && next.taskRepeatCfg?.entities[cfg.id],
      'REDUCER',
    );
    return next;
  }
  if (Object.hasOwn(taskOperations, type)) {
    requireValid(op.entityType === 'TASK' && op.opType === 'UPD', 'UNSUPPORTED');
    const shape = taskOperations[type as keyof typeof taskOperations];
    const result = z
      .strictObject({ actionPayload: shape, entityChanges: z.tuple([]) })
      .safeParse(payload);
    requireValid(result.success, 'DELTA');
    const a = result.data.actionPayload;
    const keys =
      'taskIds' in a ? a.taskIds : ['task' in a ? a.task.id : 'taskId' in a ? a.taskId : a.id];
    const declared = op.entityIds ?? [op.entityId];
    requireValid(
      keys.length &&
        keys[0] === op.entityId &&
        keys.length === declared.length &&
        keys.every((k, i) => declared[i] === k && s.task.entities[k]),
      'REFERENCE',
    );
    if ('task' in a) {
      const current = s.task.entities[a.task.id];
      requireValid(a.task.projectId === current.projectId, 'REFERENCE');
      if ('targetProjectId' in a)
        requireValid(
          !current.parentId &&
            s.project.entities[a.targetProjectId] &&
            JSON.stringify(a.task.subTaskIds ?? []) === JSON.stringify(current.subTaskIds ?? []),
          'REFERENCE',
        );
    }
    if ('parentTaskMap' in a && a.parentTaskMap)
      for (const [k, v] of Object.entries(a.parentTaskMap))
        requireValid(keys.includes(k) && s.task.entities[k]?.parentId === v, 'REFERENCE');
    const next = reduceState(s, { ...a, type });
    if ('targetProjectId' in a)
      requireValid(next.task.entities[a.task.id].projectId === a.targetProjectId, 'REDUCER');
    if ('dueWithTime' in a)
      requireValid(next.task.entities[a.task.id].dueWithTime === a.dueWithTime, 'REDUCER');
    return next;
  }
  if (type === '[MenuTree] Update Project Tree' || type === '[MenuTree] Update Tag Tree') {
    const key = type === '[MenuTree] Update Project Tree' ? 'projectTree' : 'tagTree';
    requireValid(
      s.menuTree &&
        op.entityType === 'MENU_TREE' &&
        op.opType === 'UPD' &&
        op.entityId === key &&
        (!op.entityIds || (op.entityIds.length === 1 && op.entityIds[0] === key)),
      'REFERENCE',
    );
    const result = z
      .strictObject({
        actionPayload: z.strictObject({ tree: z.array(z.unknown()) }),
        entityChanges: z.tuple([]),
      })
      .safeParse(payload);
    requireValid(result.success, 'DELTA');
    const {tree} = menu(result.data.actionPayload.tree, key === 'projectTree' ? 'p' : 't');
    const next = reduceState(s, { tree, type });
    requireValid(next.menuTree !== s.menuTree, 'REDUCER');
    return next;
  }
  if (Object.hasOwn(secondary, type)) {
    const [entity, kind, key, shape] = secondary[type as keyof typeof secondary];
    requireValid(op.entityType === entity && op.opType === kind, 'UNSUPPORTED');
    const result = z
      .strictObject({ actionPayload: shape, entityChanges: z.tuple([]) })
      .safeParse(payload);
    requireValid(result.success, 'DELTA');
    const a = result.data.actionPayload;
    const k = op.entityId;
    const target = 'id' in a ? a.id : (a as Record<string, { id: string }>)[key].id;
    requireValid(
      k && k === target && (!op.entityIds || (op.entityIds.length === 1 && op.entityIds[0] === k)),
      'REFERENCE',
    );
    const group = s[key];
    requireValid(group && Boolean(group.entities[k]) === (kind !== 'CRT'), 'REFERENCE');
    if ('taskRepeatCfg' in a && a.taskRepeatCfg.changes.startDate !== undefined) {
      const changes = a.taskRepeatCfg.changes;
      requireValid(!a.isAskToUpdateAllTaskInstances && Object.keys(changes).length===2 &&
        changes.startDate===changes.lastTaskCreationDay,'DELTA');
      validateCompletionAnchor(s,k,changes.startDate!);
    }
    if ('targetProjectId' in a) requireValid(s.project.entities[a.targetProjectId], 'REFERENCE');
    if ('projectId' in a) requireValid(s.note?.entities[k]?.projectId === a.projectId, 'REFERENCE');
    // SP's TODAY repair effect replaces ordering, not the tasks' logical dates.
    if ('tag' in a && 'changes' in a.tag && a.tag.id === 'TODAY' && type === '[Tag] Update Tag') {
      const changes = a.tag.changes as { taskIds?: string[] };
      requireValid(!changes.taskIds || changes.taskIds.every(id => s.task.entities[id]), 'REFERENCE');
    }
    const next = reduceState(s, { ...a, type });
    if (type==='[Project] Toggle hide from menu')
      requireValid(next.project.entities[k].isHiddenFromMenu===!s.project.entities[k].isHiddenFromMenu,'REDUCER');
    requireValid(
      next[key] !== group && Boolean(next[key]?.entities[k]) === (kind !== 'DEL'),
      'REDUCER',
    );
    return next;
  }
  if (type === '[Task Shared] updateTask') {
    const copy = copiedInstance.safeParse(payload);
    if (copy.success) {
      const {task} = copy.data.actionPayload;
      const {id,changes} = task;
      requireValid(op.entityType === 'TASK' && op.opType === 'UPD' && op.entityId === id &&
        isDeepStrictEqual(op.entityIds ?? [id], [id]), 'REFERENCE');
      validateCopiedInstance(s,id,changes);
      const next = reduceState(s,{type,task});
      const updated = next.task.entities[id];
      requireValid(updated && Number.isSafeInteger(updated.modified) &&
        isDeepStrictEqual(updated,{...s.task.entities[id],...changes,modified:updated.modified}), 'REDUCER');
      return next;
    }
  }
  const schema =
    type === '[Task Shared] addTask'
      ? create
      : type === '[Task] Add SubTask'
        ? subtask
        : type === '[Task Shared] updateTask'
          ? update
          : type === '[Task] Update Task Ui'
            ? ui
            : null;
  requireValid(
    schema &&
      op.entityType === 'TASK' &&
      op.opType === (schema === create || schema === subtask ? 'CRT' : 'UPD'),
    'UNSUPPORTED',
  );
  const result = z
    .strictObject({ actionPayload: schema, entityChanges: z.tuple([]) })
    .safeParse(payload);
  requireValid(result.success, 'DELTA');
  const action = result.data.actionPayload;
  const k = action.task.id;
  requireValid(
    op.entityId === k && (!op.entityIds || (op.entityIds.length === 1 && op.entityIds[0] === k)),
    'REFERENCE',
  );
  requireValid(
    (schema === ui || !('clearedFields' in action)) && !('meta' in action) && !('type' in action),
    'UNSUPPORTED',
  );
  if (schema === create) {
    const creation = create.parse(action);
    const t = creation.task;
    if (t.repeatCfgId) {
      requireValid(
        creation.workContextType === 'PROJECT' &&
          creation.workContextId === t.projectId &&
          !creation.isAddToBacklog,
        'REFERENCE',
      );
      validateInstance(s, t);
    }
    requireValid(
      !s.task.entities[k] &&
        !t.parentId &&
        s.project.entities[t.projectId]?.taskIds &&
        s.project.entities[t.projectId]?.backlogTaskIds,
      'REFERENCE',
    );
  } else if (schema === subtask) {
    const { parentId, task: t } = subtask.parse(action);
    const parent = s.task.entities[parentId];
    requireValid(
      !s.task.entities[k] &&
        parent?.timeEstimate !== undefined &&
        !parent.parentId &&
        (!t.parentId || t.parentId === parentId) &&
        t.projectId === parent.projectId,
      'HIERARCHY',
    );
  } else {
    requireValid(s.task.entities[k], 'REFERENCE');
    if (schema===update) {
      // SP convertOpToAction fills missing completion time from the journal, never the replay clock.
      const {changes}=(action as z.infer<typeof update>).task;
      if (changes.timeSpentOnDay) requireValid(!s.task.entities[k].subTaskIds?.length, 'HIERARCHY');
      if (changes.isDone && changes.doneOn==null) {
        requireValid(ms.safeParse(op.timestamp).success,'DELTA');
        Object.assign(action.task,{changes:{...changes,doneOn:op.timestamp}});
      }
    }
  }
  const next = reduceState(s, { ...action, type });
  requireValid(next.task.entities[k]?.id === k, 'REDUCER');
  if (schema === update) {
    const {timeSpentOnDay} = (action as z.infer<typeof update>).task.changes;
    if (timeSpentOnDay) {
      requireValid(isDeepStrictEqual(next.task.entities[k].timeSpentOnDay,timeSpentOnDay), 'REDUCER');
      validateTime(next.task.entities[k]);
    }
  }
  return next;
}
