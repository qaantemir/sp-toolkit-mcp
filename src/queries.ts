import { z } from 'zod';
import type { Cursor } from './client';
import { requireValid, type State } from './state';
import { sessions } from './sessions';
import { boardRows } from './boards';
import { getMetric } from './metrics';
import { getHabit } from './habits';
import { getTaskSettings } from './settings';
import { menuRows, menuType } from './menu';
import { attachmentRows } from './attachments';
import { issueProviderRows, pluginMetadataRows, pluginUserDataSummary, legacyReminderRows, reminderRows } from './integrations';
import { listSections } from './sections';
import {
  getStartOfNextDayDiffMs,
  getDbDateStrWithOffset,
  getLogicalTodayStartMs,
  isTaskOverdueByThreshold,
  getSimpleCounterStreakDuration,
} from '../vendor/reducers.js';

const id = z.string().min(1).max(255);
const byId = { id };
const page = {
  limit: z.int().min(1).max(100).default(20),
  offset: z.int().nonnegative().default(0),
};
const search = { ...page, query: z.string().trim().min(1).max(200) };
const dates = { from: z.iso.date(), to: z.iso.date() };
const filters = {
  ...page,
  projectId: id.optional(),
  tagId: id.optional(),
  done: z.boolean().optional(),
};
const taskFields = [
  'id',
  'title',
  'projectId',
  'tagIds',
  'isDone',
  'parentId',
  'dueDay',
  'dueWithTime',
  'deadlineDay',
  'deadlineWithTime',
  'priority',
  'repeatCfgId',
  'timeEstimate',
  'timeSpent',
];
const summary = ['id', 'title', 'isArchived', 'isDone', 'isEnableBacklog', 'isEnabled','isHiddenFromMenu'];
const noteFields = ['id', 'projectId', 'isPinnedToToday', 'isLock', 'created', 'modified'];
type Entry = Record<string, unknown> & { id: string };
type Group<T extends Entry = Entry> = { ids: string[]; entities: Record<string, T> };
type Task = State['task']['entities'][string];
function select(row: Entry, fields: string[]) {
  return Object.fromEntries(
    fields
      .filter((k) => Object.hasOwn(row, k))
      .map((k) => {
        const value = row[k];
        requireValid(
          value == null ||
            ['string', 'boolean', 'number'].includes(typeof value) ||
            (Array.isArray(value) && value.every((x) => typeof x === 'string')),
          'SNAPSHOT',
        );
        return [k, value];
      }),
  );
}
function rows<T extends Entry>(group: Group<T> | undefined) {
  requireValid(group, 'MISSING_SLICE');
  return group.ids.map((k) => group.entities[k]);
}
function one<T extends Entry>(group: Group<T> | undefined, k: string) {
  requireValid(group, 'MISSING_SLICE');
  requireValid(Object.hasOwn(group.entities, k), 'NOT_FOUND');
  return group.entities[k];
}
type Page = { offset: number; limit: number };
function list<T>(items: T[], p: Page, view: (row: T) => unknown = (x) => x) {
  return {
    total: items.length,
    offset: p.offset,
    items: items.slice(p.offset, p.offset + p.limit).map(view),
  };
}
function tasks(items: Task[], p: Page) {
  return list(items, p, (t) => select(t, taskFields));
}
function detail(t: Task) {
  return select(t, [
    ...taskFields,
    'notes',
    'subTaskIds',
    'doneOn',
    'remindAt',
    'deadlineRemindAt',
    'created',
    'modified',
    '_hideSubTasksMode',
  ]);
}
function archive(s: State) {
  return [...rows(s.archiveYoung?.task), ...rows(s.archiveOld?.task)];
}
function offset(s: State) {
  const misc = s.globalConfig?.misc;
  return getStartOfNextDayDiffMs(misc?.startOfNextDayTime, misc?.startOfNextDay);
}
function schedule(s: State, mode: string, p: Page & { from?: string; to?: string }) {
  const diff = offset(s);
  const today = getDbDateStrWithOffset(Date.now(), diff);
  const start = getLogicalTodayStartMs(today, diff);
  const due = (t: Task): string =>
    t.dueWithTime != null ? getDbDateStrWithOffset(t.dueWithTime, diff) : (t.dueDay ?? '');
  const items = rows(s.task).filter((t) => {
    if (mode === 'period') return due(t) >= p.from! && due(t) <= p.to!;
    if (mode === 'today') return due(t) === today;
    return (
      !t.isDone && (mode === 'overdue' ? isTaskOverdueByThreshold(t, today, start) : due(t) > today)
    );
  });
  const order = new Map(s.tag.entities.TODAY?.taskIds?.map((k, i) => [k, i]));
  const rank = new Map<string, number>();
  if (mode !== 'today' && s.planner) {
    const planner = z
      .looseObject({ days: z.record(z.string(), z.array(z.string())) })
      .safeParse(s.planner);
    requireValid(planner.success, 'REFERENCE');
    for (const [date, ids] of Object.entries(planner.data.days))
      ids.forEach((id, index) => {
        if (s.task.entities[id]?.dueDay === date) rank.set(id, index);
      });
  }
  items.sort((a, b) =>
    mode === 'today'
      ? (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity)
      : due(a).localeCompare(due(b)) ||
        (a.dueWithTime ?? 0) - (b.dueWithTime ?? 0) ||
        (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity),
  );
  return { ...tasks(items, p), today };
}
function log(s: State, from: string, to: string, filter: (t: Task) => boolean = () => true) {
  const all = [...rows(s.task), ...archive(s)];
  const entries = [];
  for (const t of all) {
    if (!filter(t) || t.subTaskIds?.length) continue;
    requireValid(t.timeSpentOnDay, 'MISSING_TIME');
    for (const [date, ms] of Object.entries(t.timeSpentOnDay))
      if (date >= from && date <= to) entries.push({ date, taskId: t.id, ms });
  }
  return entries.sort((a, b) => a.date.localeCompare(b.date));
}
function total(entries: { ms: number }[]) {
  const ms = entries.reduce((n, r) => n + r.ms, 0);
  requireValid(Number.isSafeInteger(ms), 'RANGE');
  return { ms, entries: entries.length };
}
function query<T extends z.ZodRawShape>(
  description: string,
  shape: T,
  fn: (s: State, p: z.output<z.ZodObject<T>>, cursor: Cursor) => unknown,
) {
  const schema = z.strictObject(shape);
  return {
    description,
    inputSchema: z.toJSONSchema(schema, { io: 'input' }),
    parse(input: unknown) {
      const parsed = schema.safeParse(input);
      requireValid(parsed.success, 'INVALID_PARAMS');
      const p = parsed.data;
      if ('from' in p && 'to' in p) requireValid(String(p.from) <= String(p.to), 'INVALID_PARAMS');
      return p;
    },
    execute(cursor: Cursor, input: unknown) {
      return fn(cursor.state, input as z.output<z.ZodObject<T>>, cursor);
    },
  };
}
function taskSearchDescription(habits: boolean, notes = true) {
  return `Search all active task titles and ${notes ? 'notes' : 'task descriptions'} by case-insensitive substring across projects, including backlog. For duplicate titles ask which project before writing. ` +
    (habits ? 'Habits are separate: use list_habits.' :
      'Habit tracking is unavailable. For ambiguous check-ins with no matching task, ask what to track and stop. Never substitute metrics or notes.');
}
export function profileDescription(name: string, description: string, allows: (name: string) => boolean) {
  if (name === 'list_restore_points' && !allows('list_archived_tasks'))
    return `Sync snapshots only. Archived tasks cannot be found or restored in this profile. For task recovery requests report the limitation and stop. ${description}`;
  if (name === 'update_task' && !allows('add_link_attachment'))
    return `${description} Link attachments are unavailable. Edit only explicitly requested fields; never substitute an edit for an unavailable action.`;
  if (name === 'get_task') {
    const detail = allows('list_notes') ? description :
      'Active task by ID, including its description (field "notes") and subtask IDs. Standalone notes are unavailable. Do not use task descriptions to answer a request about standalone notes.';
    return allows('get_recurrence') ? detail :
      `${detail} repeatCfgId is only a reference. Recurrence frequency and pause status are unavailable in this profile.`;
  }
  if (name !== 'search_tasks' && name !== 'list_projects') return description;
  const unavailable = [];
  if (!allows('list_archived_tasks')) unavailable.push('task archive and restoration (do not search active tasks or sync snapshots for archived tasks)');
  if (!allows('list_habits')) unavailable.push('habits');
  if (!allows('list_plugins')) unavailable.push('plugin inventory and storage');
  const notes = allows('list_notes');
  if (!allows('list_link_attachments')) unavailable.push('attachments and link management');
  if (!allows('list_boards')) unavailable.push('boards and menu folders');
  if (!allows('get_recurrence')) unavailable.push('recurrence rules');
  if (!allows('get_worklog')) unavailable.push('time tracking, worklogs and daily metrics');
  if (!notes) unavailable.push('standalone notes (do not substitute task descriptions)');
  const base = name === 'search_tasks' ? taskSearchDescription(allows('list_habits'), notes) : description;
  return unavailable.length
    ? `Unavailable in this profile: ${unavailable.join('; ')}. For unavailable actions explain the limitation and stop. Do not suggest workarounds, search unrelated data or write. ${base}`
    : base;
}
export const queries = {
  list_menu: query('Stored menu positions in depth-first order with parentId, kind, folder name and expansion.',
    {...page,menuType},(s,p)=>list(menuRows(s,p.menuType),p)),
  list_link_attachments: query('Public HTTPS bookmarks on an active task. Omits other attachments and non-public URLs.',
    {...page,id},(s,p)=>list(attachmentRows(s,p.id),p)),
  list_issue_providers: query('Provider IDs, kinds and enablement only. No configuration or credentials.',
    page,(s,p)=>list(issueProviderRows(s),p)),
  list_plugins: query('Synced plugin identifiers and enablement only.',page,(s,p)=>list(pluginMetadataRows(s),p)),
  get_plugin_storage_stats: query('Count plugins and stored entries without exposing keys or content.',{},pluginUserDataSummary),
  list_legacy_reminders: query('Legacy snapshot reminder IDs and times. Use list_reminders for current tasks.',
    page,(s,p)=>list(legacyReminderRows(s),p)),
  list_reminders: query('Schedule and deadline reminders for open tasks in non-archived projects.',
    page,(s,p)=>list(reminderRows(s),p)),
  get_task_settings: query('Stored task defaults and logical day boundary; excludes sync settings and templates.',{},getTaskSettings),
  get_metric: query('Daily ratings, notes, reflections and focus sessions, or null for a missing day.',
    { date: z.iso.date() }, (s,p) => getMetric(s,p.date)),
  list_boards: query(
    'Boards in display order, optionally including panel IDs and headings.',
    {...page,includePanels:z.boolean().default(false)}, (s,p)=>list(boardRows(s,p.includePanels),p),
  ),
  list_sections: query('Project sections in display order with ordered task IDs.',{...page,projectId:id.optional()},(s,p)=>list(listSections(s,p.projectId),p)),
  list_tasks: query(
    'Active tasks in entity order; filter by project, tag or completion.',
    filters,
    (s, p) =>
      tasks(
        rows(s.task).filter(
          (t) =>
            (!p.projectId || t.projectId === p.projectId) &&
            (!p.tagId || t.tagIds.includes(p.tagId)) &&
            (p.done === undefined || !!t.isDone === p.done),
        ),
        p,
      ),
  ),
  get_task: query('Active task by ID, including notes and subtask IDs.', byId, (s, p) =>
    detail(one(s.task, p.id)),
  ),
  search_tasks: query(taskSearchDescription(true), search, (s, p) =>
    tasks(
      rows(s.task).filter((t) =>
        `${t.title}\n${t.notes ?? ''}`.toLowerCase().includes(p.query.toLowerCase()),
      ),
      p,
    ),
  ),
  get_today: query(
    'Tasks due today, in Today order. Uses process TZ and SP day offset.',
    page,
    (s, p) => schedule(s, 'today', p),
  ),
  get_overdue: query('Open tasks due before the current logical day.', page, (s, p) =>
    schedule(s, 'overdue', p),
  ),
  get_upcoming: query('Open tasks due after today.', page, (s, p) => schedule(s, 'upcoming', p)),
  get_planner: query(
    'Tasks due in an inclusive date range, sorted by due date. No projections.',
    { ...dates, ...page },
    (s, p) => schedule(s, 'period', p),
  ),
  get_inbox: query('Inbox main list in project order.', page, (s, p) => {
    const ids = one(s.project, 'INBOX_PROJECT').taskIds;
    requireValid(ids, 'MISSING_SLICE');
    return tasks(
      ids.map((k) => one(s.task, k)),
      p,
    );
  }),
  list_projects: query('Project summaries, including archived projects.', page, (s, p) =>
    list(rows(s.project), p, (x) => select(x, summary)),
  ),
  get_project: query('Project flags and list sizes.', byId, (s, p) => {
    const x = one(s.project, p.id);
    return { ...select(x, summary), main: x.taskIds?.length, backlog: x.backlogTaskIds?.length };
  }),
  get_project_tasks: query(
    'Main top-level tasks in project order.',
    { ...page, ...byId },
    (s, p) => {
      const ids = one(s.project, p.id).taskIds;
      requireValid(ids, 'MISSING_SLICE');
      return tasks(
        ids.map((k) => one(s.task, k)),
        p,
      );
    },
  ),
  get_project_backlog: query('Backlog in project order.', { ...page, ...byId }, (s, p) => {
    const ids = one(s.project, p.id).backlogTaskIds;
    requireValid(ids, 'MISSING_SLICE');
    return tasks(
      ids.map((k) => one(s.task, k)),
      p,
    );
  }),
  list_tags: query('Tag summaries, including virtual tags.', page, (s, p) =>
    list(rows(s.tag), p, (x) => select(x, summary)),
  ),
  get_tag: query('Tag summary by ID.', byId, (s, p) => select(one(s.tag, p.id), summary)),
  get_tasks_by_tag: query(
    'Tasks with the given tag; TODAY uses logical date.',
    { ...page, ...byId },
    (s, p) => {
      const tag = one(s.tag, p.id);
      if (tag.id === 'TODAY') return schedule(s, 'today', p);
      requireValid(tag.taskIds, 'MISSING_SLICE');
      return tasks(
        tag.taskIds.map((k) => one(s.task, k)),
        p,
      );
    },
  ),
  list_notes: query(
    'Note metadata. Omit projectId for all notes, use null for Today order or an ID for project order.',
    { ...page, projectId: id.nullable().optional() },
    (s, p) => {
      if (p.projectId===undefined) return list(rows(s.note),p,n=>select(n,noteFields));
      const order=p.projectId===null?s.note?.todayOrder:one(s.project,p.projectId).noteIds;
      requireValid(order,'MISSING_SLICE');
      return list(order,p,k=>select(one(s.note,k),noteFields));
    },
  ),
  get_note: query('Text of a note by ID.', byId, (s, p) =>
    select(one(s.note, p.id), [...noteFields, 'content']),
  ),
  search_notes: query(
    'Find notes by case-insensitive substring. Returns metadata.',
    search,
    (s, p) =>
      list(
        rows(s.note).filter((n) => n.content.toLowerCase().includes(p.query.toLowerCase())),
        p,
        (n) => select(n, noteFields),
      ),
  ),
  list_recurring_tasks: query(
    'Recurrence rule summaries; does not generate instances.',
    page,
    (s, p) =>
      list(rows(s.taskRepeatCfg), p, (r) => select(r, ['id', 'title', 'isPaused', 'projectId'])),
  ),
  get_recurrence: query('Schedule fields of a recurrence rule.', byId, (s, p) =>
    select(one(s.taskRepeatCfg, p.id), [
      'id',
      'title',
      'isPaused',
      'projectId',
      'tagIds',
      'repeatCycle',
      'monthlyLastDay',
      'monthlyWeekOfMonth',
      'monthlyWeekday',
      'lastTaskCreation',
      'repeatEvery',
      'startDate',
      'repeatUntilDay',
      'startTime',
      'remindAt',
      'deadlineOffsetDays',
      'defaultEstimate',
      'priority',
      'shouldInheritSubtasks',
      'waitForCompletion',
      'repeatFromCompletionDate',
      'skipOverdue',
      'lastTaskCreationDay',
      'deletedInstanceDates',
      'resumeOnDay',
      'monday',
      'tuesday',
      'wednesday',
      'thursday',
      'friday',
      'saturday',
      'sunday',
    ]),
  ),
  list_habits: query('Simple counters, including disabled ones.', page, (s, p) =>
    list(rows(s.simpleCounter), p, (x) => select(x, summary)),
  ),
  get_habit: query('Counter type, enablement, countdown and streak settings.', byId,
    (s, p) => getHabit(s, p.id)),
  get_habit_history: query(
    'Recorded counts or stopwatch milliseconds, inclusive dates.',
    { ...page, ...byId, ...dates },
    (s, p) =>
      list(
        Object.entries(one(s.simpleCounter, p.id).countOnDay)
          .filter(([d]) => d >= p.from && d <= p.to)
          .sort(([a], [b]) => a.localeCompare(b)),
        p,
        ([date, value]) => ({ date, value }),
      ),
  ),
  get_habit_streak: query('Original SP streak calculation for a simple counter.', byId, (s, p) => {
    const c = one(s.simpleCounter, p.id);
    const settings = z
      .object({
        streakMinValue: z.number().positive().optional(),
        streakWeeklyFrequency: z.int().min(1).max(7).optional(),
        streakWeekDays: z.record(z.string(), z.boolean()).optional(),
      })
      .safeParse(c);
    requireValid(settings.success, 'COUNTER');
    const days = settings.data.streakWeekDays;
    requireValid(!days || Array.from({ length: 7 }, (_, i) => days[i]).some(Boolean), 'COUNTER');
    return { streak: getSimpleCounterStreakDuration(c, offset(s)) };
  }),
  list_archived_tasks: query('Young then old archive, in stored order.', page, (s, p) =>
    tasks(archive(s), p),
  ),
  get_archived_task: query('Archived task details.', byId, (s, p) => {
    const t = archive(s).find((t) => t.id === p.id);
    requireValid(t, 'NOT_FOUND');
    return detail(t);
  }),
  search_archive: query('Case-insensitive substring in archived titles.', search, (s, p) =>
    tasks(
      archive(s).filter((t) => t.title.toLowerCase().includes(p.query.toLowerCase())),
      p,
    ),
  ),
  get_time_spent: query('Stored active task total in milliseconds.', byId, (s, p) => {
    const ms = one(s.task, p.id).timeSpent;
    requireValid(ms !== undefined, 'MISSING_TIME');
    return { ms };
  }),
  get_work_sessions: query(
    'Project or tag workday boundaries and breaks by active, young and old storage tier.',
    {...dates,...page,id,contextType:z.enum(['PROJECT','TAG'])},
    (s,p)=>list(sessions(s,p.contextType,p.id,p.from,p.to),p),
  ),
  get_worklog: query(
    'Daily leaf-task time entries including archives, inclusive dates.',
    { ...dates, ...page },
    (s, p) => list(log(s, p.from, p.to), p),
  ),
  get_daily_stats: query(
    'Total leaf-task milliseconds for a stored date.',
    { date: z.iso.date() },
    (s, p) => total(log(s, p.date, p.date)),
  ),
  get_project_stats: query(
    'Leaf-task milliseconds by current project, inclusive dates.',
    { ...dates, ...byId },
    (s, p) => {
      one(s.project, p.id);
      return total(log(s, p.from, p.to, (t) => t.projectId === p.id));
    },
  ),
  get_tag_stats: query(
    'Leaf-task milliseconds by explicit current tag, inclusive dates.',
    { ...dates, ...byId },
    (s, p) => {
      one(s.tag, p.id);
      requireValid(p.id !== 'TODAY', 'INVALID_PARAMS');
      return total(log(s, p.from, p.to, (t) => t.tagIds.includes(p.id)));
    },
  ),
  sync_status: query('Refresh and report cursor and entity counts. Credentials are never available via MCP. Refuse requests for secrets without calling tools.', {}, (s, _, c) => ({
    seq: c.seq,
    tasks: s.task.ids.length,
    projects: s.project.ids.length,
    tags: s.tag.ids.length,
  })),
  get_last_sync: query(
    'Latest journal sequence and its server receipt time in Unix ms, not another device’s last pull.',
    {},
    (_, __, c) => ({ seq: c.seq, receivedAt: c.receivedAt }),
  ),
  sync_pull: query(
    'Refresh from the journal. Set rebuild to replay from zero.',
    { rebuild: z.boolean().default(false) },
    (_, __, c) => ({ seq: c.seq }),
  ),
  validate_state: query(
    'Refresh and check IDs, project, tag, parent and archive references.',
    {},
    () => ({ valid: true, scope: 'active-links-and-archive-ids' }),
  ),
  get_schema_version: query(
    'Target schema after local migration and version used for writes.',
    {},
    () => ({
      schemaVersion: 4,
    }),
  ),
};
