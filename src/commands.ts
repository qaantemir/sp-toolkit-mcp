import { z } from 'zod';
import { apply, requireValid, snapshot, validate, type State } from './state';
import type { connect, Cursor } from './client';
import { AppliedRefresh } from './receipt';
import { confirmationId } from './confirmation';
import { isDeepStrictEqual } from 'node:util';
import {
  DEFAULT_TAG,
  getDbDateStrWithOffset,
  getStartOfNextDayDiffMs,
} from '../vendor/reducers.js';
import {
  createRecurrence,
  completionUpdate,
  cycle,
  repeatOptions,
  skipOccurrence,
  updateRecurrence,
  pauseRecurrence,
  resumeRecurrence,
  deleteRecurrence,
} from './recurrence';
import { createTag, updateTag, deleteTag, setTaskTag } from './tags';
import { archiveSessionDays, makeArchive } from './archive';
import * as projects from './projects';
import * as habits from './habits';
import * as worklog from './worklog';
import * as hierarchy from './hierarchy';
import * as ordering from './ordering';
import * as planning from './planning';
import { plannerTransferFields, transferPlannerTask } from './planner-transfer';
import { updateSession } from './sessions';
import * as sections from './sections';
import * as boards from './boards';
import * as metrics from './metrics';
import { taskSettings, updateTaskSettings } from './settings';
import * as links from './attachments';
import { changeFolder, menuType, placeInMenu } from './menu';
import { moveAllBacklogToRegular, reorderBacklog } from './backlog';
import { reorderToday } from './today';

export type Change = {
  actionType: string;
  entityType: string;
  entityId: string;
  entityIds?: string[];
  opType: 'CRT' | 'UPD' | 'DEL' | 'MOV';
  payload: { actionPayload: object; entityChanges: object[] };
};
const id = z
  .string()
  .min(1)
  .max(255)
  .refine((k) => !Object.hasOwn(Object.prototype, k) && k !== 'prototype');
const content = z.string().min(1).max(8192);
const expectedSeq = z.int().positive();
function command<T extends z.ZodRawShape>(
  description: string,
  fields: T,
  make: (s: State, p: z.output<z.ZodObject<T>>) => Change,
  destructive = false,
) {
  const schema = z.strictObject(fields);
  return {
    schema,
    description,
    destructive,
    inputSchema: z.toJSONSchema(schema, { io: 'input' }),
    prepare(s: State, input: unknown) {
      const parsed = schema.safeParse(input);
      requireValid(parsed.success, 'INVALID_PARAMS');
      if ('parentId' in parsed.data && typeof parsed.data.parentId === 'string')
        requireValid(
          !/^SP-TEST-/i.test(s.task.entities[parsed.data.parentId]?.title.trim() ?? ''),
          'FORBIDDEN',
        );
      return make(s, parsed.data);
    },
  };
}
function note(
  action: string,
  opType: Change['opType'],
  entityId: string,
  actionPayload: object,
): Change {
  return {
    actionType: `[Note] ${action} Note`,
    entityType: 'NOTE',
    entityId,
    opType,
    payload: { actionPayload, entityChanges: [] },
  };
}
const title = z.string().trim().min(1).max(500);
const target = { expectedSeq, id };
const treeTarget = { ...target, dryRun: z.boolean().optional() };
const cascadeTarget = { ...treeTarget, confirmationId };
function taskChange(action: string, entityId: string, actionPayload: object): Change {
  return {
    actionType: `[Task Shared] ${action}`,
    entityType: 'TASK',
    entityId,
    opType: action === 'addTask' ? 'CRT' : 'UPD',
    payload: { actionPayload, entityChanges: [] },
  };
}
function active(s: State, k: string, allowParent = false, completing = false) {
  const task = s.task.entities[k];
  requireValid(task, 'NOT_FOUND');
  requireValid(!/^SP-TEST-/i.test(task.title.trim()), 'FORBIDDEN');
  requireValid((!task.repeatCfgId || (completing && !task.parentId && !task.subTaskIds?.length &&
    s.taskRepeatCfg?.entities[task.repeatCfgId]?.waitForCompletion===true)) &&
    !task.issueId && !task.issueProviderId, 'UNSUPPORTED');
  if (task.subTaskIds?.length) {
    requireValid(allowParent, 'UNSUPPORTED');
    hierarchy.tree(s,k);
  }
  return task;
}
function edit(s: State, id: string, changes: object) {
  active(s, id, !('timeEstimate' in changes));
  return taskChange('updateTask', id, { task: { id, changes } });
}
export function logicalDay(s: State, now = Date.now()) {
  const misc = s.globalConfig?.misc;
  const startOfNextDayDiffMs = getStartOfNextDayDiffMs(
    misc?.startOfNextDayTime,
    misc?.startOfNextDay,
  );
  return { today: getDbDateStrWithOffset(now, startOfNextDayDiffMs), startOfNextDayDiffMs };
}
const repeatEvery = z.int().min(1).max(365);
const stamp = z.int().positive().max(8640000000000000);
const dated = { ...target, date: z.iso.date() };
const named = { ...target, title };
const sectionTitle = title.max(200);
const sectionTask = {...target,taskId:id,afterTaskId:id.nullable()};
function destination(s: State, from: unknown, id: string) {
  const project = s.project.entities[id];
  requireValid(project && id !== from && !project.isDone && !project.isArchived, 'REFERENCE');
}
export const commands = {
  create_menu_folder: command(
    'Append a folder at root or under folderId. Supply a fresh UUID v4 as id. Returns projectTree or tagTree.',
    { expectedSeq,menuType,id:z.uuidv4(),name:sectionTitle,folderId:id.nullable() },
    (s,p)=>placeInMenu(s,p.menuType,p.id,p.folderId,p.name),
  ),
  move_menu_item: command(
    'Append a project or tag to folderId, or null for root. Returns projectTree or tagTree.',
    {...target,menuType,folderId:id.nullable()},
    (s,p)=>placeInMenu(s,p.menuType,p.id,p.folderId),
  ),
  rename_menu_folder: command(
    'Rename one project or tag folder, preserving its children and position.',
    {...target,menuType,name:sectionTitle},(s,p)=>changeFolder(s,p.menuType,p.id,p.name,false),
  ),
  delete_menu_folder: command(
    'Delete an empty menu folder after exact name confirmation. Requires SP_EXCLUSIVE_WRITER except for dryRun.',
    {...cascadeTarget,menuType,name:sectionTitle},(s,p)=>changeFolder(s,p.menuType,p.id,p.name,true),true,
  ),
  add_link_attachment: command(
    'Attach a public HTTPS bookmark without credentials, query or fragment. Returns the task ID; list links for attachment IDs.',
    {...target,url:links.linkUrl,title:links.linkTitle.optional()},
    (s,p)=>links.addLinkAttachment(s,p.id,p.url,p.title),
  ),
  update_link_attachment: command(
    'Change a public bookmark URL or title by task and attachment ID.',
    {...target,attachmentId:links.attachmentId,url:links.linkUrl.optional(),title:links.linkTitle.optional()},
    (s,{id,attachmentId,expectedSeq:_seq,...fields})=>links.updateLinkAttachment(s,id,attachmentId,fields),
  ),
  remove_link_attachment: command(
    'Remove a bookmark from a task after exact attachment ID and URL confirmation.',
    {...target,attachmentId:links.attachmentId,url:links.linkUrl},
    (s,p)=>links.removeLinkAttachment(s,p.id,p.attachmentId,p.url),true,
  ),
  update_task_settings: command(
    'Change synchronized task defaults for future actions on all devices. Returns the tasks section ID.',
    {expectedSeq,...taskSettings},
    (s,{expectedSeq:_seq,...fields})=>updateTaskSettings(s,fields),
  ),
  create_metric: command(
    'Create a missing daily metric with notes, reflection or ratings. The ID is the calendar date.',
    { expectedSeq, date: z.iso.date(), ...metrics.metricFields },
    (s, { date, expectedSeq: _seq, ...fields }) => metrics.createMetric(s, date, fields),
  ),
  update_metric: command(
    'Edit notes, ratings or a single reflection on an existing day. Preserve focus sessions.',
    { expectedSeq, id: z.iso.date(), ...metrics.metricFields },
    (s, { id, expectedSeq: _seq, ...fields }) => metrics.updateMetric(s, id, fields),
  ),
  log_focus_session: command(
    'Append a completed focus session (milliseconds) to an existing day without changing task time.',
    { expectedSeq, id: z.iso.date(), duration: metrics.focusDuration },
    (s, p) => metrics.logFocusSession(s, p.id, p.duration),
  ),
  delete_metric: command(
    'Delete a day including its focus history. Supply the entire metric returned by get_metric.',
    { expectedSeq, id: z.iso.date(), expected: metrics.expectedMetric },
    (s, p) => metrics.deleteMetric(s, p.id, p.expected),
    true,
  ),
  create_board: command('Create a two-column To Do / Done board.',{expectedSeq,title},(s,p)=>boards.createBoard(s,p.title)),
  rename_board: command('Rename an uncustomized MCP board.',named,(s,p)=>boards.renameBoard(s,p.id,p.title)),
  rename_board_panel: command(
    'Rename one column of an MCP board, retaining its filters and manual order.',
    {...named, panelId:id}, (s,p)=>boards.renameBoardPanel(s,p.id,p.panelId,p.title),
  ),
  reorder_boards: command(
    'Set the complete board order. Returns the first board ID.',
    {expectedSeq,ids:boards.boardOrder}, (s,p)=>boards.reorderBoards(s,p.ids),
  ),
  delete_board: command('Delete an uncustomized MCP board after exact title confirmation.',named,(s,p)=>boards.deleteBoard(s,p.id,p.title),true),
  create_section: command('Append an empty section to an active project.',{expectedSeq,projectId:id,title:sectionTitle},(s,p)=>sections.createSection(s,p.projectId,p.title)),
  update_section: command('Rename or expand/collapse a project section.',{...target,title:sectionTitle.optional(),isExpanded:z.boolean().optional()},(s,{id,expectedSeq:_seq,...changes})=>sections.updateSection(s,id,changes)),
  delete_section: command('Delete an empty project section after exact title confirmation.',{...target,title:sectionTitle},(s,p)=>sections.deleteSection(s,p.id,p.title),true),
  reorder_sections: command('Order all sections of one project. Supply the first section as id.',{...target,ids:z.array(id).min(2).max(100)},(s,p)=>sections.reorderSections(s,p.id,p.ids)),
  add_task_to_section: command('Place an open main task after a peer or null for first. For transfers supply source id and targetSectionId.',{...sectionTask,targetSectionId:id.optional()},(s,p)=>sections.addTaskToSection(s,p.id,p.taskId,p.afterTaskId,p.targetSectionId)),
  remove_task_from_section: command('Move an open task out of its section after an unsectioned peer or null for first.',sectionTask,(s,p)=>sections.removeTaskFromSection(s,p.id,p.taskId,p.afterTaskId)),
  create_subtask: command(
    'Append a child to an open main task with no unallocated time.',
    { expectedSeq, parentId: id, title },
    (s, p) => hierarchy.createSubtask(s, p.parentId, p.title),
  ),
  move_subtask: command(
    'Reorder or reparent a child after a sibling, or null for first. Recalculates both parents.',
    {...target, parentId:id, afterTaskId: id.nullable()},
    (s,p) => hierarchy.moveSubtask(s,p.id,p.parentId,p.afterTaskId),
  ),
  convert_to_subtask: command(
    'Nest a standalone task under another in the same project.',
    { ...target, parentId: id },
    (s, p) => hierarchy.convertToSubTask(s, p.id, p.parentId),
  ),
  convert_to_main_task: command('Promote a child to the project task list.', target, (s, p) =>
    hierarchy.convertToMainTask(s, p.id),
  ),
  pin_note: command('Pin a project note to Today.', target, (s, p) =>
    ordering.setNotePinned(s, p.id, true),
  ),
  unpin_note: command('Unpin a project note from Today.', target, (s, p) =>
    ordering.setNotePinned(s, p.id, false),
  ),
  reorder_projects: command(
    'Order selected active project siblings in a menu folder; missing slots may be added at root.',
    { expectedSeq, ids: z.array(id).min(2).max(100) },
    (s, p) => ordering.reorderProjects(s, p.ids),
  ),
  reorder_backlog: command(
    'Move a backlog task after another task in that backlog, or null for first.',
    {...target,afterTaskId:id.nullable()},(s,p)=>reorderBacklog(s,p.id,p.afterTaskId),
  ),
  move_all_from_backlog: command(
    'Append the full backlog to the main list. Supply the project id and every backlog task ID in current order.',
    {...target,ids:z.array(id).min(1).max(1000)},
    (s,p)=>moveAllBacklogToRegular(s,p.id,p.ids),
  ),
  reorder_today: command(
    'Move an open untimed main task after another task due today, or null for first. Returns TODAY.',
    {...target,afterTaskId:id.nullable()},(s,p)=>reorderToday(s,p.id,p.afterTaskId),
  ),
  reorder_tags: command(
    'Order selected sibling tags within their existing menu slots.',
    { expectedSeq, ids: z.array(id).min(2).max(100) },
    (s, p) => ordering.reorderTags(s, p.ids),
  ),
  reorder_tasks: command(
    'Move an open main task after an open project peer or null for first. Returns the project ID.',
    { ...target, afterTaskId: id.nullable() },
    (s, p) => {
      active(s, p.id);
      return ordering.reorderTasks(s, p.id, p.afterTaskId);
    },
  ),
  reorder_notes: command(
    'Supply the complete note order for a project or null for Today.',
    { expectedSeq, projectId: id.nullable(), ids: z.array(id).min(1).max(200) },
    (s, p) => ordering.reorderNotes(s, p.projectId, p.ids),
  ),
  set_reminder: command(
    'Set a reminder in Unix ms for a timed task.',
    { ...target, remindAt: z.int().positive() },
    (s, p) => planning.setReminder(s, p.id, p.remindAt),
  ),
  remove_reminder: command('Dismiss a reminder without unscheduling.', target, (s, p) =>
    planning.removeReminder(s, p.id),
  ),
  remove_time_spent: command(
    'Subtract milliseconds from a daily leaf balance.',
    { ...dated, duration: z.int().positive().max(86400000) },
    (s, p) => worklog.removeTimeSpent(s, p.id, p.date, p.duration),
    true,
  ),
  update_worklog: command(
    'Set daily leaf balance in milliseconds, not a session.',
    { ...dated, duration: z.int().nonnegative().max(86400000) },
    (s, p) => worklog.updateWorklog(s, p.id, p.date, p.duration),
    true,
  ),
  round_time_spent: command(
    'Round daily task time to an SP interval.',
    {
      ...dated,
      roundTo: worklog.intervals,
      isRoundUp: z.boolean().default(false),
    },
    (s, p) => worklog.roundTimeSpent(s, p.id, p.date, p.roundTo, p.isRoundUp),
    true,
  ),
  create_project: command(
    'Create a project only when explicitly requested, optionally enabling backlog. A board requires create_board. If unavailable, report the limitation without creating a project.',
    { expectedSeq, title, isEnableBacklog: z.boolean().default(false) },
    (s, p) => projects.createProject(s, p.title, crypto.randomUUID(), p.isEnableBacklog),
  ),
  move_to_backlog: command(
    'Move an active top-level task into its enabled project backlog.',
    target,
    (s, p) => planning.setBacklog(s, p.id, true),
  ),
  remove_from_backlog: command('Return a backlog task to its project list.', target, (s, p) =>
    planning.setBacklog(s, p.id, false),
  ),
  plan_for_day: command(
    'Plan an untimed open task for a future logical day.',
    { ...dated, addToTop: z.boolean().default(false) },
    (s, p) => planning.planForDay(s, p.id, p.date, p.addToTop),
  ),
  transfer_planner_task: command(
    'Move an open, untimed top-level leaf between two future Planner days. targetIndex is zero-based in the stored destination list.',
    { ...target, ...plannerTransferFields },
    (s, p) => transferPlannerTask(s, p.id, p.prevDay, p.newDay, p.targetIndex),
  ),
  reorder_planner: command(
    'Move a task within a future day using zero-based planner indexes.',
    {
      expectedSeq,
      date: z.iso.date(),
      fromIndex: z.int().nonnegative(),
      toIndex: z.int().nonnegative(),
    },
    (s, p) => planning.reorderPlanner(s, p.date, p.fromIndex, p.toIndex),
  ),
  update_project: command('Rename a project other than Inbox, preserving tasks and notes.', named, (s, p) =>
    projects.updateProject(s, p.id, p.title),
  ),
  set_project_hidden: command('Hide or show an active project in the menu without archiving it.',
    {...target,hidden:z.boolean()},(s,p)=>projects.setProjectHidden(s,p.id,p.hidden)),
  archive_project: command('Archive a project without moving or completing its tasks.', target, (s, p) =>
    projects.archiveProject(s, p.id),
  ),
  unarchive_project: command('Restore an archived project that was not completed.', target, (s, p) =>
    projects.unarchiveProject(s, p.id),
  ),
  complete_project: command('Complete and archive a project with no unfinished tasks.', target, (s, p) =>
    projects.completeProject(s, p.id, Date.now()),
  ),
  reopen_project: command('Reopen a completed project without changing task status.', target, (s, p) =>
    projects.reopenProject(s, p.id),
  ),
  delete_project: command(
    'Delete an empty default project. Confirm title and, if present, every active session date. Requires SP_EXCLUSIVE_WRITER except for dryRun.',
    {...cascadeTarget,title,sessionDates:z.array(z.iso.date()).min(1).max(100).optional()},
    (s, p) => projects.deleteProject(s, p.id, p.title, p.sessionDates),
    true,
  ),
  move_task: command(
    'Transfer a main task and its children to another project. Never use for backlog, even with dryRun. The minimal profile cannot manage backlog: report this limitation. Other profiles require move_to_backlog.',
    { ...treeTarget, targetProjectId: id },
    (s, p) => {
      const t = hierarchy.tree(s, p.id);
      destination(s, t.projectId, p.targetProjectId);
      return taskChange('moveToOtherProject', p.id, {
        task: t,
        targetProjectId: p.targetProjectId,
      });
    },
  ),
  move_note: command(
    'Move a note to an active project, preserving its Today pin.',
    { ...target, targetProjectId: id },
    (s, p) => {
      const n = s.note?.entities[p.id];
      requireValid(n && !n.isLock && (n.projectId || n.isPinnedToToday), 'REFERENCE');
      destination(s, n.projectId, p.targetProjectId);
      return {
        actionType: '[Note] Move to other project',
        entityId: p.id,
        entityType: 'NOTE',
        opType: 'UPD',
        payload: {
          actionPayload: { note: n, targetProjectId: p.targetProjectId },
          entityChanges: [],
        },
      };
    },
  ),
  create_habit: command(
    'Create a click counter (default), stopwatch or repeating countdown. Stopwatch goals and countdownDuration are in ms. Weekdays use 0 for Sunday.',
    { expectedSeq, title, type: habits.habitType.optional(), ...habits.habitFields },
    (s, { title, expectedSeq: _seq, ...fields }) =>
      habits.createHabit(s, title, crypto.randomUUID(), fields, logicalDay(s).today),
  ),
  update_habit: command(
    'Edit name, enablement, countdown or streak goal. Disabling streaks clears the goal, preserving history. Avoid requires a recorded day.',
    { ...target, title: title.optional(), ...habits.habitFields },
    (s, { id, expectedSeq: _seq, ...changes }) => habits.updateHabit(s, id, changes),
  ),
  add_habit_time: command(
    'Add elapsed milliseconds to a stopwatch for a date. Does not switch a device timer on or off.',
    { ...dated, duration: habits.habitDuration },
    (s, p) => habits.addHabitTime(s, p.id, p.date, p.duration),
  ),
  delete_habit: command(
    'Delete a counter and its history after title confirmation.',
    named,
    (s, p) => habits.deleteHabit(s, p.id, p.title),
    true,
  ),
  increment_habit: command('Add one click or completed countdown for a date.', dated, (s, p) =>
    habits.incrementHabit(s, p.id, p.date),
  ),
  decrement_habit: command(
    'Subtract one click or countdown for a date, clamped to zero.',
    dated,
    (s, p) => habits.decrementHabit(s, p.id, p.date),
    true,
  ),
  set_habit_value: command(
    'Replace the daily count or absolute stopwatch time in milliseconds.',
    { ...dated, value: z.int().nonnegative() },
    (s, p) => habits.setHabit(s, p.id, p.date, p.value),
    true,
  ),
  set_deadline: command(
    'Set either a day or Unix-ms deadline. Optional deadlineRemindAt for timed deadlines.',
    { ...target, deadlineDay: z.iso.date().optional(), deadlineWithTime:stamp.optional(), deadlineRemindAt:stamp.optional() },
    (s, p) => {
      requireValid(!active(s, p.id, true).isDone, 'CONFLICT');
      requireValid(Boolean(p.deadlineDay) !== Boolean(p.deadlineWithTime) &&
        (!p.deadlineRemindAt || (p.deadlineWithTime && p.deadlineRemindAt <= p.deadlineWithTime)), 'INVALID_PARAMS');
      const { today, startOfNextDayDiffMs } = logicalDay(s);
      return taskChange('setDeadline', p.id, {
        taskId: p.id,
        ...(p.deadlineDay ? {deadlineDay:p.deadlineDay} : {deadlineWithTime:p.deadlineWithTime}),
        ...(p.deadlineRemindAt && {deadlineRemindAt:p.deadlineRemindAt}),
        autoPlanToday: today,
        autoPlanStartOfNextDayDiffMs: startOfNextDayDiffMs,
      });
    },
  ),
  remove_deadline: command('Remove an existing task deadline.', target, (s, p) => {
    const t = active(s, p.id, true);
    requireValid(t.deadlineDay || t.deadlineWithTime, 'CONFLICT');
    return taskChange('removeDeadline', p.id, { taskId: p.id });
  }),
  clear_deadline_reminder: command('Dismiss the deadline reminder without moving or clearing the deadline.',target,(s,p)=>{
    const task=active(s,p.id,true);
    requireValid(task.deadlineRemindAt!=null && (task.deadlineDay || task.deadlineWithTime),'CONFLICT');
    return taskChange('clearDeadlineReminder',p.id,{taskId:p.id});
  }),
  reschedule_task: command(
    'Move a timed task to a future Unix timestamp in ms, without a reminder.',
    { ...target, dueWithTime: z.int().positive().max(8640000000000000) },
    (s, p) => {
      const task = active(s, p.id);
      requireValid(
        task.dueWithTime && !task.isDone && !task.remindAt && p.dueWithTime > Date.now(),
        'CONFLICT',
      );
      return taskChange('reScheduleTaskWithTime', p.id, {
        task,
        dueWithTime: p.dueWithTime,
        isMoveToBacklog: false,
      });
    },
  ),
  plan_for_today: command(
    'Plan one open standalone task for the current logical day.',
    target,
    (s, p) => {
      const t = active(s, p.id);
      requireValid(!t.isDone && !t.parentId && !t.dueWithTime && !t.dueDay, 'UNSUPPORTED');
      return taskChange('planTasksForToday', p.id, {
        taskIds: [p.id],
        ...logicalDay(s),
        isClearScheduledTime: true,
      });
    },
  ),
  remove_from_today: command('Unschedule an untimed task planned for today.', target, (s, p) => {
    const t = active(s, p.id);
    const { today } = logicalDay(s);
    requireValid(t.dueDay === today && !t.dueWithTime && !t.parentId, 'UNSUPPORTED');
    return taskChange('unscheduleTask', p.id, { id: p.id, today, isLeaveInToday: false });
  }),
  create_recurrence: command(
    'Link a planned leaf to a paused rule. repeatFromCompletionDate waits for SP completion; weeks become 7 × days (max 365 days). Pair time (HH:mm) with reminder. Templates apply to future copies.',
    { ...target, repeatEvery, repeatCycle: cycle.default('DAILY'), ...repeatOptions.shape },
    (s, {id,expectedSeq:_seq, repeatEvery,repeatCycle,...options}) => createRecurrence(s, id, crypto.randomUUID(), repeatEvery, repeatCycle,options),
  ),
  update_recurrence: command(
    'Set the title or interval of a paused calendar rule without rewriting existing tasks.',
    { ...target, repeatEvery:repeatEvery.optional(),title:title.optional() },
    (s, {id, expectedSeq:_seq,...changes}) => updateRecurrence(s, id,changes),
  ),
  skip_occurrence: command(
    'Skip a future uncreated occurrence of a fixed calendar rule.',
    dated,
    (s, p) => skipOccurrence(s, p.id, p.date, logicalDay(s).today),
    true,
  ),
  resume_recurrence: command(
    'Resume a calendar rule without backfilling missed days.',
    target,
    (s, p) => {
      const date = new Date(logicalDay(s).today + 'T00:00:00Z');
      date.setUTCDate(date.getUTCDate() - 1);
      return resumeRecurrence(s, p.id, date.toISOString().slice(0, 10));
    },
  ),
  pause_recurrence: command('Pause an active rule without a dated pause.', target, (s, p) =>
    pauseRecurrence(s, p.id),
  ),
  delete_recurrence: command(
    'Delete a paused rule and unlink active and archived instances. Requires SP_EXCLUSIVE_WRITER except for dryRun.',
    { ...cascadeTarget, title },
    (s, p) => deleteRecurrence(s, p.id, p.title),
    true,
  ),
  create_tag: command(
    'Create a regular tag with SP default settings.',
    { expectedSeq, title },
    (s, p) => createTag(s, p.title, crypto.randomUUID(), Date.now(), DEFAULT_TAG),
  ),
  update_tag: command('Rename a regular tag.', { ...target, title }, (s, p) =>
    updateTag(s, p.id, p.title),
  ),
  delete_tag: command(
    'Delete an unreferenced regular tag after exact title confirmation. Requires SP_EXCLUSIVE_WRITER except for dryRun.',
    { ...cascadeTarget, title },
    (s, p) => deleteTag(s, p.id, p.title),
    true,
  ),
  add_tag_to_task: command(
    'Assign a regular tag to a task or subtask.',
    { ...target, tagId: id },
    (s, p) => setTaskTag(s, p.id, p.tagId, true),
  ),
  remove_tag_from_task: command(
    'Unassign a regular tag from a task or subtask.',
    { ...target, tagId: id },
    (s, p) => setTaskTag(s, p.id, p.tagId, false),
  ),
  archive_task: command(
    'Archive a completed tree and up to 19 additionalIds (completed roots) plus historical sessions across all contexts. First dryRun, show the plan and stop. Wait for a new user message explicitly approving that plan before execution. Confirm the exact sessionDays. Requires SP_EXCLUSIVE_WRITER except for dryRun.',
    { ...cascadeTarget, additionalIds:z.array(id).min(1).max(19).optional(), sessionDays: z.array(z.strictObject({
      contextType:z.enum(['PROJECT','TAG']), id, date:z.iso.date(),
    })).max(500).optional() },
    (s, p) => {
      const change = makeArchive(s,p.id,false,p.additionalIds);
      requireValid(p.dryRun || isDeepStrictEqual(archiveSessionDays(s),p.sessionDays ?? []), 'CONFLICT');
      return change;
    },
    true,
  ),
  restore_task: command(
    'Restore a tree at the end of its project, reopening only its root. Preview affected IDs with dryRun.',
    treeTarget,
    (s, p) => makeArchive(s, p.id, true),
  ),
  delete_task: command(
    'Delete an unscheduled main task and its time. Confirm every child ID and title in order. Requires SP_EXCLUSIVE_WRITER except for dryRun.',
    { ...cascadeTarget, title, children: z.array(z.strictObject({id, title})).min(1).max(100).optional() },
    (s, p) => {
      const task = hierarchy.tree(s, p.id);
      requireValid(
        task.title === p.title &&
          (p.dryRun || isDeepStrictEqual(p.children ?? [], task.subTasks.map(({id,title}) => ({id,title})))) &&
          [s.task.entities[p.id],...task.subTasks].every(t => !t.notes && Array.isArray(t.attachments) && !t.attachments.length),
        'FORBIDDEN',
      );
      if (task.subTasks.length) {
        // SuperSync checks conflicts only for IDs declared by the creator.
        const taskIds = [p.id, ...task.subTasks.map(t => t.id)];
        return {
          ...taskChange('deleteTasks', p.id, { taskIds }),
          entityIds: taskIds,
          opType: 'DEL',
        };
      }
      return {
        ...taskChange('deleteTask', p.id, { task }),
        opType: 'DEL',
      };
    },
    true,
  ),
  create_task: command(
    'Create a project task at the top of its active list.',
    {
      expectedSeq,
      projectId: id,
      title,
      notes: z.string().max(8192).optional(),
      timeEstimate: z.int().nonnegative().optional(),
    },
    (s, p) => {
      const project = s.project.entities[p.projectId];
      requireValid(project?.taskIds && !project.isArchived && !project.isDone, 'REFERENCE');
      const id = crypto.randomUUID();
      const task = {
        id,
        projectId: p.projectId,
        title: p.title,
        created: Date.now(),
        subTaskIds: [],
        timeSpentOnDay: {},
        timeSpent: 0,
        timeEstimate: p.timeEstimate ?? 0,
        ...(p.notes !== undefined ? { notes: p.notes } : {}),
        isDone: false,
        tagIds: [],
        attachments: [],
      };
      return taskChange('addTask', id, {
        task,
        workContextId: p.projectId,
        workContextType: 'PROJECT',
        isAddToBottom: false,
        isAddToBacklog: false,
      });
    },
  ),
  update_task: command(
    'Change title, notes, priority (1–3, null clears) or a leaf task estimate in ms.',
    {
      ...target,
      title: title.optional(),
      priority: z.literal([1,2,3]).nullable().optional(),
      notes: z.string().max(8192).optional(),
      timeEstimate: z.int().nonnegative().optional(),
    },
    (s, { id, expectedSeq:_seq, ...changes }) => {
      requireValid(Object.keys(changes).length, 'INVALID_PARAMS');
      return edit(s, id, changes);
    },
  ),
  complete_task: command('Complete an open task. Waiting repeat leaves may need a second, non-atomic rule update. Retry with fresh seq after reconciliation.', target, (s, p) => {
    const task = active(s,p.id,true,true);
    if (task.isDone && task.repeatCfgId) {
      const missing=completionUpdate(s,p.id);
      requireValid(missing,'CONFLICT');
      return missing;
    }
    requireValid(!task.isDone && (task.subTaskIds ?? []).every(k => s.task.entities[k].isDone), 'CONFLICT');
    return taskChange('updateTask',p.id, {task:{id:p.id, changes:{ isDone: true, doneOn: Date.now() }}});
  }),
  reopen_task: command('Reopen a completed task without changing its children.', target, (s, p) => {
    requireValid(active(s, p.id, true).isDone, 'CONFLICT');
    return edit(s, p.id, { isDone: false });
  }),
  schedule_task: command(
    'Schedule an open unscheduled leaf task at a future Unix timestamp in ms.',
    { ...target, dueWithTime: z.int().positive().max(8640000000000000) },
    (s, p) => {
      const task = active(s, p.id);
      requireValid(
        !task.isDone && !task.dueWithTime && !task.dueDay && p.dueWithTime > Date.now(),
        'CONFLICT',
      );
      return taskChange('scheduleTaskWithTime', p.id, {
        task,
        dueWithTime: p.dueWithTime,
        isMoveToBacklog: false,
      });
    },
  ),
  unschedule_task: command('Remove a task schedule and its reminder without changing child schedules.', target, (s, p) => {
    const t = active(s, p.id, true);
    requireValid(t.dueWithTime || t.dueDay, 'CONFLICT');
    return taskChange('unscheduleTask', p.id, { id: p.id });
  }),
  update_work_session: command(
    'Correct an active project/tag day. Unix ms, break count and break ms. Returns the composite context key.',
    {...dated,contextType:z.enum(['PROJECT','TAG']),startAt:stamp.optional(),endAt:stamp.optional(),
      breakCount:z.int().nonnegative().optional(),breakMs:z.int().nonnegative().max(86400000).optional()},
    (s,p)=>updateSession(s,p.contextType,p.id,p.date,{
      ...(p.startAt !== undefined && {s:p.startAt}),...(p.endAt !== undefined && {e:p.endAt}),
      ...(p.breakCount !== undefined && {b:p.breakCount}),...(p.breakMs !== undefined && {bt:p.breakMs}),
    }),true,
  ),
  add_time_spent: command(
    'Add up to one day of work in ms to a leaf task.',
    { ...target, date: z.iso.date(), duration: z.int().positive().max(86400000) },
    (s, p) => {
      active(s, p.id);
      const changes = { taskId: p.id, date: p.date, duration: p.duration };
      const meta = { entityType: 'TASK', entityId: p.id, opType: 'UPD' as const };
      return {
        ...meta,
        actionType: '[TimeTracking] Sync time spent',
        payload: { actionPayload: changes, entityChanges: [{ ...meta, changes }] },
      };
    },
  ),
  set_subtask_visibility: command(
    'Show all subtasks, hide completed subtasks, or collapse the whole list.',
    {...target,mode:z.enum(['show','hide-done','hide-all'])},
    (s,p)=>{
      const t=active(s,p.id,true);
      requireValid(t.subTaskIds?.length,'HIERARCHY');
      const mode=p.mode==='show'?undefined:p.mode==='hide-done'?1:2;
      requireValid(t._hideSubTasksMode!==mode,'CONFLICT');
      const actionPayload=mode ? {task:{id:p.id,changes:{_hideSubTasksMode:mode}}}
        : {task:{id:p.id,changes:{}},clearedFields:['_hideSubTasksMode']};
      return {actionType:'[Task] Update Task Ui',entityType:'TASK',opType:'UPD',entityId:p.id,
        payload:{actionPayload,entityChanges:[]}};
    },
  ),
  create_note: command(
    'Create a project note, or pass projectId:null to create a note pinned only to Today.',
    { expectedSeq, projectId: id.nullable(), content },
    (s, p) => {
      requireValid(s.note && (p.projectId===null || s.project.entities[p.projectId]?.noteIds), 'REFERENCE');
      const id = crypto.randomUUID(),
        created = Date.now();
      return note('Add', 'CRT', id, {
        note: {
          id,
          projectId: p.projectId,
          content: p.content,
          created,
          modified: created,
          isPinnedToToday: p.projectId===null,
        },
      });
    },
  ),
  update_note: command('Change content or lock state. Unlock a locked note separately before editing.',
    {...target,content:content.optional(),isLock:z.boolean().optional()}, (s, p) => {
    const n=s.note?.entities[p.id];
    requireValid(n,'NOT_FOUND');
    requireValid(p.content!==undefined || p.isLock!==undefined,'INVALID_PARAMS');
    requireValid(!n.isLock || (p.isLock===false && p.content===undefined),'FORBIDDEN');
    return note('Update', 'UPD', p.id, {
      note: { id: p.id, changes: {
        ...(p.content!==undefined && {content:p.content,modified:Date.now()}),
        ...(p.isLock!==undefined && {isLock:p.isLock}),
      } },
    });
  }),
  delete_note: command(
    'Permanently delete an unlocked, unpinned project note or a Today-only note.',
    { expectedSeq, id },
    (s, p) => {
      const n = s.note?.entities[p.id];
      requireValid(n, 'NOT_FOUND');
      requireValid(
        !n.isLock && n.isPinnedToToday===(n.projectId===null) &&
          s.note?.todayOrder.includes(p.id)===n.isPinnedToToday,
        'REFERENCE',
      );
      return note('Delete', 'DEL', p.id, {
        id: p.id,
        projectId: n.projectId,
        isPinnedToToday: n.isPinnedToToday,
        note: n,
      });
    },
    true,
  ),
};
export async function execute(
  pull: ReturnType<typeof connect>,
  base: Cursor,
  name: keyof typeof commands,
  input: Record<string, unknown>,
  allowDelete: boolean,
  batch?: import('./outbox').Intent['batch'],
) {
  const cmd = commands[name];
  requireValid(!cmd.destructive || allowDelete, 'FORBIDDEN');
  const pending = await pull.pending();
  const finish = async (next: Cursor, id: string, entityId: string) => {
    if (name==='complete_task' && entityId===input.id && next.state.task.entities[entityId]?.repeatCfgId) {
      const anchor=completionUpdate(next.state,entityId);
      if (anchor) {
        const state=apply(structuredClone(next.state),anchor,anchor.payload);
        validate(state);
        requireValid(snapshot.safeParse(state).success,'SNAPSHOT');
        try {
          const second=await pull.send(next,anchor,{name,input:{...input,expectedSeq:next.seq}},state);
          await second.confirm();
          return {next:second.next,data:{id:entityId,operationId:id,operationIds:[id,second.id],status:'confirmed'}};
        } catch (error) {
          if (error instanceof AppliedRefresh) throw error;
          return {next,data:{id:entityId,operationId:id,status:'partial'},error};
        }
      }
    }
    return {next,data:{id:name==='complete_task'?String(input.id):entityId,operationId:id,status:'confirmed'}};
  };
  if (pending) {
    const { next, id, confirm } = await pending.resume(base, { name, input, ...(batch && {batch}) });
    await confirm();
    return finish(next,id,pending.entityId!);
  }
  const change = cmd.prepare(base.state, input);
  if (name==='complete_task' && change.entityType==='TASK_REPEAT_CFG')
    requireValid(base.localCompletion===input.id,'CONFLICT');
  if (change.entityType === 'TASK')
    requireValid(
      !/^SP-TEST-/i.test(base.state.task.entities[change.entityId]?.title.trim() ?? ''),
      'FORBIDDEN',
    );
  requireValid(input.expectedSeq === base.seq, 'CONFLICT');
  const expected = apply(structuredClone(base.state), change, change.payload);
  if (name==='complete_task' && change.entityType==='TASK') completionUpdate(expected,change.entityId);
  validate(expected);
  requireValid(snapshot.safeParse(expected).success, 'SNAPSHOT');
  if (input.dryRun === true) {
    const timer = await pull.timer?.();
    if (timer) worklog.requireTimerTarget(expected, timer.value.id);
    const id = change.entityId;
    if (name === 'delete_recurrence') {
      const state=base.state;
      const affectedIds=[id,...[state.task,state.archiveYoung!.task,state.archiveOld!.task]
        .flatMap(group=>group.ids.filter(k=>group.entities[k].repeatCfgId===id))];
      requireValid(affectedIds.length<=200,'RESULT_LIMIT');
      return {next:base,data:{id,status:'preview',affectedIds,operationId:undefined}};
    }
    if (name === 'delete_project' || name === 'delete_tag' || name === 'delete_menu_folder')
      return { next:base, data:{id,status:'preview',affectedIds:[id],operationId:undefined,
        ...(name === 'delete_project' && {sessionDates:input.sessionDates ?? []})} };
    const task = base.state.task.entities[id] ?? expected.task.entities[id];
    const roots = [id,...(input.additionalIds as string[] ?? [])];
    return {next: base, data: {id, status:'preview', affectedIds:name === 'archive_task' ? change.entityIds! : [id,...(task.subTaskIds ?? [])],
      ...(name === 'archive_task' && {sessionDays:archiveSessionDays(base.state)}),
      timeSpent:name === 'archive_task' ? roots.reduce((sum,k)=>sum+(base.state.task.entities[k].timeSpent ?? 0),0)
        : task.timeSpent, operationId:undefined}};
  }
  const { next, id, confirm } = await pull.send(base, change, { name, input, batch }, expected);
  requireValid(
    isDeepStrictEqual(expected.menuTree, next.state.menuTree) &&
      isDeepStrictEqual(expected.section, next.state.section) &&
      isDeepStrictEqual(expected.boards, next.state.boards) &&
      isDeepStrictEqual(expected.metric, next.state.metric) &&
      isDeepStrictEqual(expected.globalConfig, next.state.globalConfig) &&
      isDeepStrictEqual(expected.timeTracking, next.state.timeTracking) &&
      isDeepStrictEqual(expected.planner, next.state.planner) &&
      isDeepStrictEqual(expected.note, next.state.note) &&
      isDeepStrictEqual(expected.simpleCounter, next.state.simpleCounter) &&
      isDeepStrictEqual(expected.taskRepeatCfg, next.state.taskRepeatCfg) &&
      isDeepStrictEqual(expected.project, next.state.project) &&
      isDeepStrictEqual(expected.tag, next.state.tag) &&
      isDeepStrictEqual(expected.archiveYoung, next.state.archiveYoung) &&
      isDeepStrictEqual(expected.archiveOld, next.state.archiveOld),
    'UNCONFIRMED',
  );
  if (name === 'plan_for_day')
    requireValid(next.state.task.entities[change.entityId]?.dueDay === input.date, 'UNCONFIRMED');
  if (name === 'transfer_planner_task')
    requireValid(next.state.task.entities[change.entityId]?.dueDay === input.newDay, 'UNCONFIRMED');
  if (name === 'archive_task') {
    requireValid(
      change.entityIds?.every(k => !next.state.task.entities[k] &&
        next.state.archiveYoung?.task.entities[k]),
      'UNCONFIRMED',
    );
  } else if (name === 'delete_task') {
    requireValid((change.entityIds ?? [change.entityId]).every(k => !next.state.task.entities[k]), 'UNCONFIRMED');
  } else if (change.entityType === 'TASK') {
    const t = next.state.task.entities[change.entityId];
    if (name==='set_subtask_visibility')
      requireValid(t?._hideSubTasksMode===(input.mode==='show'?undefined:input.mode==='hide-done'?1:2),'UNCONFIRMED');
    if (name === 'create_subtask' || name === 'convert_to_subtask' || name === 'move_subtask')
      requireValid(t?.parentId === input.parentId, 'UNCONFIRMED');
    if (name === 'convert_to_main_task') requireValid(t && !t.parentId, 'UNCONFIRMED');
    if (name === 'set_reminder' || name === 'remove_reminder')
      requireValid(t?.remindAt === input.remindAt, 'UNCONFIRMED');
    if (name === 'plan_for_today')
      requireValid(t?.dueDay === logicalDay(base.state).today, 'UNCONFIRMED');
    if (name === 'remove_from_today') requireValid(!t?.dueDay, 'UNCONFIRMED');
    if (name === 'restore_task')
      requireValid(
        t && !t.isDone && [t.id,...(t.subTaskIds ?? [])].every(k =>
          isDeepStrictEqual(next.state.task.entities[k],expected.task.entities[k]) &&
          !next.state.archiveYoung?.task.entities[k] && !next.state.archiveOld?.task.entities[k]),
        'UNCONFIRMED',
      );
    if (name === 'add_tag_to_task' || name === 'remove_tag_from_task')
      requireValid(
        t?.tagIds.includes(String(input.tagId)) === (name === 'add_tag_to_task'),
        'UNCONFIRMED',
      );
    requireValid(
      t && t.projectId === expected.task.entities[change.entityId].projectId,
      'UNCONFIRMED',
    );
    if (name === 'set_deadline') requireValid(t.deadlineDay === input.deadlineDay &&
      t.deadlineWithTime === input.deadlineWithTime && t.deadlineRemindAt === input.deadlineRemindAt, 'UNCONFIRMED');
    if (name === 'remove_deadline')
      requireValid(!t.deadlineDay && !t.deadlineWithTime, 'UNCONFIRMED');
    if (name === 'clear_deadline_reminder') {
      const old=base.state.task.entities[t.id];
      requireValid(t.deadlineRemindAt==null && old.deadlineDay===t.deadlineDay && old.deadlineWithTime===t.deadlineWithTime,'UNCONFIRMED');
    }
    if (name === 'move_task') requireValid(t.projectId === input.targetProjectId, 'UNCONFIRMED');
    if (name==='reorder_backlog') {
      const list=next.state.project.entities[t.projectId].backlogTaskIds;
      const position=list?.indexOf(t.id);
      requireValid(list && position!==undefined && position>=0 && (list[position-1] ?? null)===input.afterTaskId,'UNCONFIRMED');
    }
    if (name === 'update_task')
      for (const field of ['notes', 'timeEstimate','priority'])
        if (field in input) requireValid(t[field] === input[field], 'UNCONFIRMED');
    if (name === 'create_task' || (name === 'update_task' && 'title' in input))
      requireValid(t.title === String(input.title).trim(), 'UNCONFIRMED');
    if (name === 'complete_task' || name === 'reopen_task')
      requireValid(t.isDone === (name === 'complete_task'), 'UNCONFIRMED');
    if (name === 'schedule_task' || name === 'reschedule_task' || name === 'unschedule_task')
      requireValid(t.dueWithTime === input.dueWithTime, 'UNCONFIRMED');
    if (name === 'unschedule_task') requireValid(!t.dueDay && !t.remindAt, 'UNCONFIRMED');
    if (
      name === 'add_time_spent' || name === 'remove_time_spent' ||
      name === 'update_worklog' || name === 'round_time_spent'
    )
      requireValid(
        t.timeSpent === expected.task.entities[t.id].timeSpent &&
          isDeepStrictEqual(t.timeSpentOnDay, expected.task.entities[t.id].timeSpentOnDay),
        'UNCONFIRMED',
      );
  }
  await confirm();
  return finish(next,id,change.entityId);
}
