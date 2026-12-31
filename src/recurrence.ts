import { z } from 'zod';
import {
  DEFAULT_TASK,
  TASK_REPEAT_WEEKDAY_MAP,
  getDbDateStr,
  getDbDateStrWithOffset,
  getEffectiveLastTaskCreationDay,
  getNewestPossibleDueDate,
  getNextRepeatOccurrence,
  getRepeatableTaskId,
  getRepeatableSubTaskId,
  getRepeatDeadlineDay,
  getRepeatDueWithTime,
  getStartOfNextDayDiffMs,
  remindOptionToMilliseconds,
  getRepeatableTaskIdDay,
  getRepeatInstanceDay,
  getTaskPriority,
  reduce,
} from '../vendor/reducers.js';
import type { Change } from './commands';
import { requireValid, apply, type State } from './state';
import { addTaskToSection, listSections } from './sections';

const remove = '[Task Shared] deleteTaskRepeatCfg';
export const recurrenceTypes: string[] = [remove];
const key = z
  .string()
  .min(1)
  .max(255)
  .refine((k) => !Object.hasOwn(Object.prototype, k) && k !== 'prototype');
const title = z.string().trim().min(1).max(500);
const interval = z.int().min(1).max(365);
export const cycle = z.enum(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']);
const reminder = z.enum(['DoNotRemind','AtStart','m5','m10','m15','m30','h1']);
const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const estimate = z.int().nonnegative().max(86400000);
const templates = z.array(z.strictObject({
  title, timeEstimate:estimate.optional(), notes:z.string().max(8192).optional(),
})).min(1).max(16);
export const repeatOptions = z.strictObject({
  repeatFromCompletionDate:z.boolean().optional(),
  waitForCompletion:z.boolean().optional(),
  startTime:clockTime.optional(), remindAt:reminder.optional(),
  repeatUntilDay:z.iso.date().optional(), deadlineOffsetDays:z.int().min(0).max(3650).optional(),
  subTaskTemplates:templates.optional(),
});
function validTime(cfg: Record<string,unknown>) {
  return (cfg.startTime == null && cfg.remindAt == null) ||
    (clockTime.safeParse(cfg.startTime).success && reminder.safeParse(cfg.remindAt).success);
}
function change(
  actionType: string,
  opType: Change['opType'],
  entityId: string,
  actionPayload: object,
): Change {
  return {
    actionType,
    opType,
    entityId,
    entityType: 'TASK_REPEAT_CFG',
    payload: { actionPayload, entityChanges: [] },
  };
}
function linked(s: State, id: string) {
  return [s.task, s.archiveYoung?.task, s.archiveOld?.task].flatMap((group) =>
    group ? Object.values(group.entities).filter((t) => t.repeatCfgId === id) : [],
  );
}
function rule(s: State, id: string) {
  requireValid(key.safeParse(id).success, 'INVALID_PARAMS');
  const cfg = s.taskRepeatCfg?.entities[id];
  requireValid(cfg && cfg.id === id, 'NOT_FOUND');
  requireValid(typeof cfg.isPaused === 'boolean' && cfg.resumeOnDay === undefined, 'UNSUPPORTED');
  return cfg;
}

// The existing untimed task is the first occurrence; no scheduling effect is needed.
export function createRecurrence(s: State, taskId: string, id: string, repeatEvery = 1,
  repeatCycle: z.infer<typeof cycle> = 'DAILY', options:z.infer<typeof repeatOptions>={}): Change {
  requireValid(
    key.safeParse(taskId).success &&
      key.safeParse(id).success &&
      interval.safeParse(repeatEvery).success && cycle.safeParse(repeatCycle).success,
    'INVALID_PARAMS',
  );
  const t = s.task.entities[taskId];
  requireValid(t && s.taskRepeatCfg, 'NOT_FOUND');
  requireValid(!s.taskRepeatCfg.entities[id] && !linked(s, id).length, 'REFERENCE');
  const project = s.project.entities[t.projectId];
  requireValid(
    project?.taskIds?.includes(taskId) &&
      !project.isArchived &&
      !t.isDone &&
      !t.parentId &&
      !t.issueId &&
      !t.subTaskIds?.length &&
      !t.repeatCfgId &&
      t.dueWithTime == null &&
      t.remindAt == null &&
      t.dueDay &&
      z.iso.date().safeParse(t.dueDay).success &&
      title.safeParse(t.title).success &&
      !/^SP-TEST-/i.test(t.title) &&
      t.tagIds.every((k) => s.tag.entities[k]),
    'UNSUPPORTED',
  );
  const parsed = repeatOptions.safeParse(options);
  requireValid(parsed.success && validTime(parsed.data) &&
    (!parsed.data.repeatUntilDay || parsed.data.repeatUntilDay >= t.dueDay) &&
     !parsed.data.subTaskTemplates?.some(c=>/^SP-TEST-/i.test(c.title)),'INVALID_PARAMS');
  const after = parsed.data.repeatFromCompletionDate === true;
  requireValid(!after || parsed.data.waitForCompletion !== false,'INVALID_PARAMS');
  // SP's after-completion form stores weeks as a multiple of seven days.
  if (after && repeatCycle === 'WEEKLY') {
    repeatCycle = 'DAILY';
    repeatEvery *= 7;
    requireValid(interval.safeParse(repeatEvery).success, 'INVALID_PARAMS');
  }
  const weekday = repeatCycle === 'WEEKLY' ? new Date(`${t.dueDay}T12:00:00`).getDay() : -1;
  return change('[TaskRepeatCfg][Task] Add TaskRepeatCfg to Task', 'CRT', id, {
    taskId,
    taskRepeatCfg: {
      id,
      title: t.title,
      projectId: t.projectId,
      tagIds: [...t.tagIds],
      order: 0,
      ...parsed.data,
      ...(parsed.data.subTaskTemplates && {shouldInheritSubtasks:true,disableAutoUpdateSubtasks:true}),
      ...(t.notes && {notes:t.notes}),
      ...(t.timeEstimate && !parsed.data.subTaskTemplates && {defaultEstimate:t.timeEstimate}),
      ...(getTaskPriority(t.priority) && {priority:getTaskPriority(t.priority)}),
      isPaused: true,
      repeatCycle,
      // SP data-repair.ts fills every missing weekday with false on cold import.
      ...Object.fromEntries(TASK_REPEAT_WEEKDAY_MAP.map((day, index) => [day, index === weekday])),
      quickSetting: !after && repeatCycle === 'DAILY' && repeatEvery === 1 ? 'DAILY' : 'CUSTOM',
      repeatEvery,
      startDate: t.dueDay,
      lastTaskCreationDay: t.dueDay,
      lastTaskCreation: new Date(`${t.dueDay}T12:00:00`).getTime(),
      skipOverdue: !after && repeatCycle === 'DAILY' && repeatEvery === 1,
      repeatFromCompletionDate: after,
      waitForCompletion: after || parsed.data.waitForCompletion === true,
    },
  });
}
function update(id: string, changes: object) {
  return change('[TaskRepeatCfg] Update TaskRepeatCfg', 'UPD', id, {
    taskRepeatCfg: { id, changes },
    isAskToUpdateAllTaskInstances: false,
  });
}
export function updateRecurrence(
  s: State,
  id: string,
  changes: { title?: string; repeatEvery?: number },
): Change {
  const cfg = rule(s, id);
  const parsed = z
    .strictObject({ title: title.optional(), repeatEvery: interval.optional() })
    .safeParse(changes);
  requireValid(parsed.success && (parsed.data.title || parsed.data.repeatEvery), 'INVALID_PARAMS');
  requireValid(cfg.isPaused && cycle.safeParse(cfg.repeatCycle).success, 'UNSUPPORTED');
  return update(id, parsed.data);
}
export function pauseRecurrence(s: State, id: string): Change {
  requireValid(!rule(s, id).isPaused, 'UNSUPPORTED');
  return update(id, { isPaused: true });
}
function validGate(cfg: ReturnType<typeof rule>) {
  return [cfg.repeatFromCompletionDate,cfg.waitForCompletion].every(v=>v===undefined || typeof v==='boolean') &&
    (!cfg.repeatFromCompletionDate || cfg.waitForCompletion===true);
}

function completionDay(s: State, t: State['task']['entities'][string]) {
  const misc = s.globalConfig?.misc;
  if (!t.isDone || typeof t.doneOn !== 'number' || !Number.isSafeInteger(t.doneOn) ||
      t.doneOn <= 0 || t.doneOn > 8640000000000000) return;
  return getDbDateStrWithOffset(t.doneOn, getStartOfNextDayDiffMs(misc?.startOfNextDayTime,misc?.startOfNextDay));
}

export function validateCompletionAnchor(s: State, id: string, date: string, taskId?: string) {
  const cfg = rule(s,id);
  requireValid(cfg.repeatFromCompletionDate===true && validGate(cfg) && s.archiveYoung && s.archiveOld,'UNSUPPORTED');
  const cursor = getEffectiveLastTaskCreationDay(cfg);
  requireValid(typeof cursor === 'string' && linked(s,id).some(t => {
    if ((taskId && taskId!==t.id) || completionDay(s,t) !== date || typeof t.created !== 'number') return false;
    const created = getDbDateStr(new Date(t.created));
    const due = t.dueDay || (t.dueWithTime && getDbDateStr(new Date(t.dueWithTime)));
    return created === cursor || (created < cursor && due === cursor);
  }), 'CONFLICT');
}

export function completionUpdate(s: State, taskId: string) {
  const task=s.task.entities[taskId];
  if (!task?.repeatCfgId) return;
  const cfg=rule(s,task.repeatCfgId);
  requireValid(validGate(cfg) && cfg.waitForCompletion===true,'UNSUPPORTED');
  if (!cfg.repeatFromCompletionDate) return;
  const date=completionDay(s,task);
  requireValid(date,'CONFLICT');
  if (cfg.startDate===date && cfg.lastTaskCreationDay===date) return;
  const cursor=getEffectiveLastTaskCreationDay(cfg);
  requireValid(typeof cursor==='string' && typeof task.created==='number','UNSUPPORTED');
  const created=getDbDateStr(new Date(task.created));
  if (created<cursor && linked(s,cfg.id).some(t=>t.id!==taskId &&
      typeof t.created==='number' && getDbDateStr(new Date(t.created))===cursor)) return;
  validateCompletionAnchor(s,cfg.id,date,taskId);
  return update(cfg.id,{startDate:date,lastTaskCreationDay:date});
}

export function dueAfterWait(s: State, taskId: string, today: string) {
  const id=s.task.entities[taskId]?.repeatCfgId;
  if (!id) return;
  const cfg=rule(s,id);
  if (!cfg.waitForCompletion || cfg.repeatFromCompletionDate || cfg.isPaused ||
      linked(s,id).some(t=>!t.isDone)) return;
  requireValid(s.archiveYoung && s.archiveOld,'MISSING_SLICE');
  const due=getNewestPossibleDueDate(cfg,new Date(`${today}T12:00:00`));
  if (due) return {id,date:getDbDateStr(due)};
}

function requireCompletion(s: State, cfg: ReturnType<typeof rule>, existing?: string) {
  if (!cfg.waitForCompletion) return;
  requireValid(s.archiveYoung && s.archiveOld, 'MISSING_SLICE');
  const prior = linked(s,cfg.id).filter(t=>t.id!==existing);
  requireValid(prior.every(t=>t.isDone) && (!cfg.repeatFromCompletionDate ||
    (cfg.startDate === cfg.lastTaskCreationDay && prior.some(t=>completionDay(s,t)===cfg.startDate))), 'CONFLICT');
}

function requireSlot(cfg: ReturnType<typeof rule>, date: string, error: string) {
  const start = z.iso.date().optional().safeParse(cfg.startDate);
  const cursor = z.iso.date().safeParse(getEffectiveLastTaskCreationDay(cfg));
  const every = interval.safeParse(cfg.repeatEvery);
  const skipped = z.array(z.iso.date()).safeParse(cfg.deletedInstanceDates ?? []);
  requireValid(
    start.success &&
      cursor.success &&
      every.success &&
      skipped.success &&
      cycle.safeParse(cfg.repeatCycle).success &&
      validGate(cfg) &&
      validTime(cfg) &&
      z.iso.date().optional().safeParse(cfg.repeatUntilDay).success,
    'UNSUPPORTED',
  );
  const noon = new Date(`${date}T12:00:00`);
  requireValid(
    z.iso.date().safeParse(date).success &&
      getNewestPossibleDueDate(cfg, noon)?.getTime() === noon.getTime(),
    error,
  );
  requireValid(!skipped.data.includes(date), 'CONFLICT');
  return skipped.data;
}
export function skipOccurrence(s: State, id: string, date: string, today: string): Change {
  const cfg = rule(s, id);
  requireValid(date > today, 'INVALID_PARAMS');
  requireValid(!cfg.repeatFromCompletionDate,'UNSUPPORTED');
  const skipped = requireSlot(cfg, date, 'INVALID_PARAMS');
  requireValid(!existingInstance(s, id, date), 'CONFLICT');
  return update(id, { deletedInstanceDates: [...skipped, date] });
}
function existingInstance(s: State, id: string, date: string) {
  let match: string | undefined;
  for (const t of linked(s, id)) {
    // Rescheduling changes dueDay, not the occurrence the task represents.
    const instanceDay =
      getRepeatableTaskIdDay(t.id, id) ??
      (typeof t.created === 'number' && Number.isFinite(new Date(t.created).getTime())
        ? getRepeatInstanceDay(t, id)
        : undefined);
    requireValid(instanceDay, 'UNSUPPORTED');
    if (instanceDay === date) {
      requireValid(!match, 'CONFLICT');
      match = t.id;
    }
  }
  return match;
}

export function validateCopiedInstance(s: State, id: string, changes: { repeatCfgId: string; created: number }) {
  const cfg = s.taskRepeatCfg?.entities[changes.repeatCfgId];
  const task = s.task.entities[id];
  requireValid(task && !task.parentId && !task.repeatCfgId && cfg?.projectId === task.projectId &&
    s.archiveYoung && s.archiveOld, 'REFERENCE');
  const date = getRepeatInstanceDay({id,created:changes.created}, changes.repeatCfgId);
  requireValid(z.iso.date().safeParse(date).success && !existingInstance(s, changes.repeatCfgId, date), 'CONFLICT');
}

export function validateInstance(s: State, task: State['task']['entities'][string]) {
  const id = task.repeatCfgId!;
  const date = getRepeatableTaskIdDay(task.id, id);
  requireValid(date && date === task.dueDay, 'REFERENCE');
  const cfg = rule(s, id);
  requireValid(
    cfg.projectId === task.projectId &&
      !s.archiveYoung?.task.entities[task.id] &&
      !s.archiveOld?.task.entities[task.id],
    'REFERENCE',
  );
  requireValid(!cfg.isPaused && task.dueWithTime == null, 'UNSUPPORTED');
  requireSlot(cfg, date, 'DELTA');
  requireCompletion(s,cfg);
  requireValid(!existingInstance(s, id, date), 'CONFLICT');
}

// The SP service emits addTask and the cursor update separately. Rebuild the
// remaining suffix from immutable occurrence identity after an interrupted run.
export function occurrence(s: State, id: string, date: string, today: string) {
  const cfg = rule(s, id);
  requireValid(s.archiveYoung && s.archiveOld, 'MISSING_SLICE');
  requireValid(!cfg.isPaused && z.iso.date().safeParse(date).success, 'INVALID_PARAMS');
  const existing = existingInstance(s, id, date);
  const cursor=getEffectiveLastTaskCreationDay(cfg);
  if (existing && cursor === date)
    return { taskId: existing, changes: [] as Change[] };
  const skipped = new Set(requireSlot(cfg, date, 'INVALID_PARAMS'));
  requireCompletion(s,cfg,existing);
  const created = new Date(`${date}T12:00:00`).getTime();
  let next = getNextRepeatOccurrence(cfg, new Date(`${cursor}T12:00:00`));
  while (next && skipped.delete(getDbDateStr(next)))
    next = getNextRepeatOccurrence(cfg, next);
  const latestDue = cfg.waitForCompletion && !cfg.repeatFromCompletionDate && date<=today &&
    getNewestPossibleDueDate(cfg,new Date(`${today}T12:00:00`))?.getTime()===created;
  requireValid(next?.getTime() === created || latestDue, 'CONFLICT');
  const advance = update(id, { lastTaskCreationDay: date, lastTaskCreation: created });
  if (existing && (!s.task.entities[existing] || existing!==getRepeatableTaskId(id,date)))
    return { taskId: existing, changes: [advance] };
  const projectId = key.safeParse(cfg.projectId);
  const tags = z.array(key).safeParse(cfg.tagIds);
  const children = templates.safeParse(cfg.subTaskTemplates);
  requireValid(
    projectId.success && s.project.entities[projectId.data]?.taskIds &&
    !s.project.entities[projectId.data].isArchived && !s.project.entities[projectId.data].isDone &&
    tags.success && tags.data.every((k) => s.tag.entities[k]) &&
    title.safeParse(cfg.title).success && !/^SP-TEST-/i.test(String(cfg.title).trim()) &&
    z.int().nonnegative().optional().safeParse(cfg.defaultEstimate).success &&
    z.string().max(8192).optional().safeParse(cfg.notes).success &&
    z.int().min(0).max(3650).optional().safeParse(cfg.deadlineOffsetDays).success &&
    (!cfg.shouldInheritSubtasks || (children.success && !cfg.defaultEstimate)) &&
    (!cfg.skipOverdue || date >= today) &&
    (!existing || !/^SP-TEST-/i.test(s.task.entities[existing].title.trim())),
    'UNSUPPORTED',
  );
  const taskId = getRepeatableTaskId(id, date);
  requireValid(key.safeParse(taskId).success && (!s.task.entities[taskId] || existing===taskId) &&
    !s.archiveYoung.task.entities[taskId] && !s.archiveOld.task.entities[taskId], 'REFERENCE');
  const misc = s.globalConfig?.misc;
  const offset = getStartOfNextDayDiffMs(misc?.startOfNextDayTime,misc?.startOfNextDay);
  const deadlineDay = getRepeatDeadlineDay(cfg,date);
  const task = {
    ...structuredClone(DEFAULT_TASK), id: taskId, title: cfg.title, projectId: projectId.data,
    repeatCfgId: id, created, dueDay: date, tagIds: tags.data.filter(k => k !== 'TODAY'),
    timeEstimate: cfg.defaultEstimate ?? 0, priority: getTaskPriority(cfg.priority), notes: cfg.notes ?? '',
    ...(deadlineDay && {deadlineDay}),
  };
  const add: Change = {
    entityId: taskId, entityType: 'TASK', opType: 'CRT', actionType: '[Task Shared] addTask',
    payload: {actionPayload: {
      task, workContextType: 'PROJECT', workContextId: task.projectId,
      isAddToBacklog: false, isAddToBottom: Number(cfg.order) > 0,
      ...(deadlineDay===today && {autoPlanToday:today,autoPlanStartOfNextDayDiffMs:offset}),
    }, entityChanges: []},
  };
  const changes = existing ? [] : [add];
  const current = s.task.entities[taskId];
  const prior = s.task.ids.map(k=>s.task.entities[k])
    .filter(t=>t.id!==taskId && !t.parentId && t.repeatCfgId===id)
    .sort((a,b)=>Number(b.created)-Number(a.created))[0];
  if (prior && s.section!==undefined) {
    const sections = listSections(s,projectId.data);
    const target = sections.find(row=>row.taskIds.includes(prior.id));
    const actual = sections.find(row=>row.taskIds.includes(taskId));
    if (actual) requireValid(actual===target,'CONFLICT');
    else if (target) {
      const anchor = target.taskIds[target.taskIds.indexOf(prior.id)-1] ?? null;
      const placed = existing ? s : apply(structuredClone(s),add,add.payload);
      changes.push(addTaskToSection(placed,target.id,taskId,anchor));
    }
  }
  if (cfg.startTime) {
    const dueWithTime=getRepeatDueWithTime(cfg.startTime,created,offset);
    const remindAt=remindOptionToMilliseconds(dueWithTime,cfg.remindAt);
    if (current?.dueWithTime!=null)
      requireValid(current.dueWithTime===dueWithTime && current.remindAt===remindAt,'CONFLICT');
    else {
      requireValid(!current || (current.dueDay===date && !current.isDone && current.projectId===task.projectId),'CONFLICT');
      changes.push({entityId:taskId,entityType:'TASK',opType:'UPD',actionType:'[Task Shared] scheduleTaskWithTime',
        payload:{actionPayload:{task:current??task,dueWithTime,...(remindAt!==undefined && {remindAt}),
          isMoveToBacklog:false,isSkipAutoRemoveFromToday:date===today},entityChanges:[]}});
    }
  }
  if (cfg.shouldInheritSubtasks && children.success) {
    const present=current?.subTaskIds ?? [];
    requireValid(!current || (!current.timeSpent && !current.isDone && current.projectId===task.projectId &&
      current.title===task.title && present.length<=children.data.length),'CONFLICT');
    for (const [i,c] of children.data.entries()) {
      const childId=getRepeatableSubTaskId(taskId,i);
      requireValid(key.safeParse(childId).success && !/^SP-TEST-/i.test(c.title) &&
        !s.archiveYoung.task.entities[childId] && !s.archiveOld.task.entities[childId],'REFERENCE');
      const priorChild=s.task.entities[childId];
      if (i<present.length) {
        requireValid(present[i]===childId && priorChild?.parentId===taskId && priorChild.title===c.title &&
          priorChild.timeEstimate===(c.timeEstimate??0) && priorChild.notes===(c.notes??''),'CONFLICT');
        continue;
      }
      requireValid(!priorChild,'CONFLICT');
      changes.push({entityId:childId,entityType:'TASK',opType:'CRT',actionType:'[Task] Add SubTask',
        payload:{actionPayload:{parentId:taskId,task:{...structuredClone(DEFAULT_TASK),
          id:childId,projectId:task.projectId,parentId:taskId,created,title:c.title,notes:c.notes??'',
          timeEstimate:c.timeEstimate??0}},entityChanges:[]}});
    }
  }
  // Commit the cursor last so interrupted scheduling/child creation remains resumable.
  return { taskId, changes: [...changes,advance] };
}
// Caller supplies the previous logical workday (not necessarily calendar yesterday).
export function resumeRecurrence(s: State, id: string, logicalYesterday: string): Change {
  const cfg = rule(s, id);
  requireValid(z.iso.date().safeParse(logicalYesterday).success, 'INVALID_PARAMS');
  const cursor = z.iso.date().safeParse(getEffectiveLastTaskCreationDay(cfg));
  const project = key.safeParse(cfg.projectId);
  const tags = z.array(key).safeParse(cfg.tagIds);
  requireValid(
    cfg.isPaused &&
      cycle.safeParse(cfg.repeatCycle).success &&
      project.success &&
      s.project.entities[project.data] &&
      !s.project.entities[project.data].isArchived &&
      tags.success &&
      tags.data.every((k) => s.tag.entities[k]) &&
      title.safeParse(cfg.title).success &&
      validTime(cfg) &&
      validGate(cfg) &&
      cursor.success &&
      interval.safeParse(cfg.repeatEvery).success,
    'UNSUPPORTED',
  );
  // getResumeCursorChanges: skip missed days, never rewind a newer cursor.
  return update(
    id,
    cursor.data >= logicalYesterday
      ? { isPaused: false }
      : {
          isPaused: false,
          lastTaskCreationDay: logicalYesterday,
          lastTaskCreation: new Date(`${logicalYesterday}T12:00:00`).getTime(),
        },
  );
}
export function deleteRecurrence(s: State, id: string, expectedTitle: string): Change {
  const cfg = rule(s, id);
  requireValid(s.archiveYoung && s.archiveOld,'MISSING_SLICE');
  requireValid(
    cfg.isPaused &&
      title.safeParse(expectedTitle).success &&
      cfg.title === expectedTitle &&
      !/^SP-TEST-/i.test(expectedTitle) &&
      linked(s, id).every((t) => !/^SP-TEST-/i.test(t.title)),
    'FORBIDDEN',
  );
  return change(remove, 'DEL', id, { taskRepeatCfgId: id });
}

// taskRepeatCfgSharedMetaReducer and TaskArchiveService perform the same unlink.
function unlink(group: State['task'], id: string) {
  const entities = { ...group.entities };
  for (const t of Object.values(entities))
    if (t.repeatCfgId === id) entities[t.id] = { ...t, repeatCfgId: undefined };
  return { ...group, entities };
}
export function applyRecurrence(
  s: State,
  op: Parameters<typeof apply>[1],
  payload: unknown,
): State {
  requireValid(
    op.actionType === remove && op.entityType === 'TASK_REPEAT_CFG' && op.opType === 'DEL',
    'UNSUPPORTED',
  );
  const parsed = z
    .strictObject({
      actionPayload: z.strictObject({ taskRepeatCfgId: key }),
      entityChanges: z.tuple([]),
    })
    .safeParse(payload);
  requireValid(parsed.success, 'DELTA');
  const { taskRepeatCfgId: id } = parsed.data.actionPayload;
  requireValid(
    op.entityId === id &&
      (!op.entityIds || (op.entityIds.length === 1 && op.entityIds[0] === id)) &&
      s.taskRepeatCfg?.entities[id]?.id === id,
    'REFERENCE',
  );
  const { taskRepeatCfg } = reduce(
    { ...s, tasks: s.task, projects: s.project },
    { type: remove, taskRepeatCfgId: id },
  );
  requireValid(
    taskRepeatCfg && !taskRepeatCfg.entities[id] && !taskRepeatCfg.ids.includes(id),
    'REDUCER',
  );
  const next = { ...s, taskRepeatCfg, task: unlink(s.task, id) };
  for (const k of ['archiveYoung', 'archiveOld'] as const) {
    const archive = s[k];
    if (archive) next[k] = { ...archive, task: unlink(archive.task, id) };
  }
  return next;
}
