import { test, expect, vi } from 'vitest';
import { queries } from '../src/queries';
import { apply, snapshot, validate } from '../src/state';
import { examples, fixture } from './examples';
import { commands } from '../src/commands';

const state = snapshot.parse(fixture());
const cursor = { state, seq: 1, receivedAt: 123, clock: { lab: 1 }, seen: new Set<string>() };
test('legacy completion uses the producer timestamp, preserves explicit dates and never invents a schedule',()=>{
  const op={actionType:'[Task Shared] updateTask',entityType:'TASK',opType:'UPD',entityId:'b',timestamp:1718352000000};
  const payload={actionPayload:{task:{id:'b',changes:{isDone:true}}},entityChanges:[]};
  const s=structuredClone(state);
  delete s.task.entities.b.dueDay;
  const done=apply(s,op,payload).task.entities.b;
  expect(done.doneOn).toBe(op.timestamp);
  expect(done.dueDay).toBeUndefined();
  expect(payload.actionPayload.task.changes).toEqual({isDone:true});
  expect(()=>apply(s,{...op,timestamp:undefined},payload)).toThrow('DELTA');
  const explicit={task:{id:'b',changes:{isDone:true,doneOn:op.timestamp-50}}};
  expect(apply(s,op,{...payload,actionPayload:explicit}).task.entities.b.doneOn).toBe(op.timestamp-50);
});
test('worklog counts archived leaves but excludes the extra time stored on a parent', () => {
  const s = structuredClone(state);
  s.archiveYoung!.task.entities.a.timeSpent = 0;
  expect(() => validate(s)).toThrow('RANGE');
  s.archiveYoung!.task.entities.a.timeSpent = 1250;
  const parent = s.task.entities.t;
  parent.subTaskIds = ['b'];
  s.task.entities.b.parentId = 't';
  s.project.entities.INBOX_PROJECT.backlogTaskIds = [];
  const range = { from: '2026-03-01', to: '2026-03-02' };
  parent.timeSpentOnDay = { [range.from]: 1500, [range.to]: 400 };
  parent.timeSpent = 1900;
  validate(s);
  const c = { ...cursor, state: s };
  expect(queries.get_time_spent.execute(c, { id: parent.id })).toEqual({ ms: 1900 });
  expect(queries.get_worklog.execute(c, queries.get_worklog.parse(range))).toMatchObject({
    total: 2,
    items: [
      { date: range.from, taskId: 'b', ms: 1250 },
      { date: range.from, taskId: 'a', ms: 1250 },
    ],
  });
  const total = { ms: 2500, entries: 2 };
  expect(queries.get_daily_stats.execute(c, { date: range.from })).toEqual(total);
  expect(queries.get_daily_stats.execute(c, { date: range.to })).toEqual({ ms: 0, entries: 0 });
  expect(queries.get_project_stats.execute(c, { ...range, id: parent.projectId })).toEqual(total);
  expect(queries.get_tag_stats.execute(c, { ...range, id: 'g' })).toEqual({ ms: 1250, entries: 1 });

  parent.timeSpentOnDay[range.from] = 1000;
  parent.timeSpent = 1400;
  expect(() => validate(s)).toThrow('RANGE');
});
test('virtual Today follows its stored order including timed tasks omitted from the order', () => {
  const c = structuredClone(cursor);
  const { tag, task } = c.state;
  tag.ids.push('TODAY');
  tag.entities.TODAY = { id: 'TODAY', title: 'Today', taskIds: ['b', 't'] };
  task.entities.b.dueDay = '2026-03-01';
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(2026, 2, 1, 12));
    const q = queries.get_tasks_by_tag;
    const today = () => q.execute(c, q.parse({ id: 'TODAY' }));
    expect(today()).toMatchObject({ items: [{ id: 'b' }, { id: 't' }] });
    delete task.entities.b.dueDay;
    task.entities.b.dueWithTime = Date.now();
    tag.entities.TODAY.taskIds = ['t'];
    expect(today()).toMatchObject({ items: [{ id: 't' }, { id: 'b' }] });
  } finally {
    vi.useRealTimers();
  }
});
test('delete refuses marker, mismatched title, linked task and forged children', () => {
  const s = structuredClone(state);
  const t = s.task.entities.t;
  t.attachments = [];
  const args = { id: 't', title: t.title, expectedSeq: 1 };
  expect(() => commands.delete_task.prepare(s, { ...args, title: 'wrong' })).toThrow('FORBIDDEN');
  const op = commands.delete_task.prepare(s, args);
  expect(() => apply(s, op, op.payload)).toThrow('UNSUPPORTED');
  expect(() =>
    apply(s, op, { entityChanges: [], actionPayload: { task: { ...t, subTasks: [{ id: 'b' }] } } }),
  ).toThrow('DELTA');
  t.title = 'SP-TEST-protected';
  expect(() => commands.delete_task.prepare(s, { ...args, title: t.title })).toThrow('FORBIDDEN');
});
test('remote time delta checks footprint, daily balance and total', () => {
  const op = {
    actionType: '[TimeTracking] Sync time spent',
    entityType: 'TASK',
    entityId: 't',
    opType: 'UPD',
  };
  const actionPayload = { taskId: 't', date: '2026-03-01', duration: 250 };
  const change = { entityType: 'TASK', entityId: 't', opType: 'UPD', changes: actionPayload };
  const next = apply(state, op, { actionPayload, entityChanges: [change] });
  validate(next);
  expect(next.task.entities.t).toMatchObject({
    timeSpent: 1500,
    timeSpentOnDay: { '2026-03-01': 1500 },
  });
  expect(() =>
    apply(state, op, { actionPayload, entityChanges: [{ ...change, entityId: 'b' }] }),
  ).toThrow('DELTA');
  expect(() =>
    apply(state, op, { actionPayload: { ...actionPayload, duration: -1251 }, entityChanges: [] }),
  ).toThrow('RANGE');
});
test('repeat creation requires a fresh rule and valid linked entities', () => {
  const op = {
    actionType: '[TaskRepeatCfg][Task] Add TaskRepeatCfg to Task',
    entityType: 'TASK_REPEAT_CFG',
    entityId: 'new',
    opType: 'CRT',
  };
  const cfg = {
    id: 'new',
    title: 'Rule',
    projectId: 'INBOX_PROJECT',
    tagIds: ['g'],
    isPaused: true,
    repeatEvery: 1,
    repeatCycle: 'DAILY',
  };
  const payload = { actionPayload: { taskId: 't', taskRepeatCfg: cfg }, entityChanges: [] };
  const next = apply(state, op, payload);
  validate(next);
  expect(next.task.entities.t.repeatCfgId).toBe('new');
  expect(() => apply(next, op, payload)).toThrow('REFERENCE');
  expect(() =>
    apply(state, op, { ...payload, actionPayload: { taskId: 'missing', taskRepeatCfg: cfg } }),
  ).toThrow('REFERENCE');
});
test('new task keeps ordering and tag links; reject duplicates, dangling and mixed envelopes', () => {
  const task = { ...state.task.entities.t, id: 'fresh' };
  const op = {
    actionType: '[Task Shared] addTask',
    entityType: 'TASK',
    opType: 'CRT',
    entityId: task.id,
    entityIds: [task.id],
  };
  const payload = {
    actionPayload: {
      task,
      isAddToBottom: false,
      isAddToBacklog: false,
      workContextId: task.projectId,
      workContextType: 'PROJECT',
    },
    entityChanges: [],
  };
  const next = apply(state, op, payload);
  validate(next);
  expect(next.project.entities.INBOX_PROJECT.taskIds).toEqual(['fresh', 't']);
  expect(next.tag.entities.g.taskIds).toContain('fresh');
  expect(() => apply(next, op, payload)).toThrow('REFERENCE');
  expect(() => apply(state, { ...op, entityIds: ['t', 'fresh'] }, payload)).toThrow('REFERENCE');
  for (const extra of [{ parentId: 't' }, { repeatCfgId: 'r' }, { projectId: 'missing' }]) {
    expect(() =>
      apply(state, op, {
        ...payload,
        actionPayload: { ...payload.actionPayload, task: { ...task, ...extra } },
      }),
    ).toThrow('REFERENCE');
  }
  const archiveCollision = structuredClone(state);
  archiveCollision.archiveOld!.task = structuredClone(state.task);
  expect(() => validate(archiveCollision)).toThrow('ARCHIVE');
});
test('planner rejects forged footprint, parent links, or invalid deadlines before replay', () => {
  const op = {
    actionType: '[Task Shared] planTasksForToday',
    entityType: 'TASK',
    opType: 'UPD',
    entityId: 't',
  };
  const plan = { taskIds: ['t'], today: '2026-03-01', startOfNextDayDiffMs: 0 };
  for (const change of [
    { taskIds: ['t', 'b'] },
    { parentTaskMap: { t: 'b' } },
    { parentTaskMap: { b: 't' } },
  ]) {
    expect(() =>
      apply(state, op, { actionPayload: { ...plan, ...change }, entityChanges: [] }),
    ).toThrow('REFERENCE');
  }
  expect(() =>
    apply(
      state,
      { ...op, actionType: '[Task Shared] setDeadline' },
      {
        actionPayload: {
          taskId: 't',
          deadlineDay: '2026-03-01',
          deadlineWithTime: 1,
          autoPlanToday: plan.today,
          autoPlanStartOfNextDayDiffMs: 0,
        },
        entityChanges: [],
      },
    ),
  ).toThrow('DELTA');
});
test('rejects malformed links and secret-shaped data instead of surfacing it', () => {
  const c = structuredClone(cursor);
  c.state.task.entities.t.priority = { token: 'MUST_NOT_LEAK' };
  expect(() => queries.get_task.execute(c, { id: 't' })).toThrow('SNAPSHOT');
  c.state.task.entities.t.dueWithTime = 1;
  expect(() => validate(c.state)).toThrow('REFERENCE');
  const menu = { ...state, menuTree: { tagTree: [], projectTree: [] } };
  const op = {
    actionType: '[MenuTree] Update Tag Tree',
    entityType: 'MENU_TREE',
    opType: 'UPD',
    entityId: 'tagTree',
    entityIds: ['tagTree'],
  };
  const tree = [{ id: 'g', k: 't' }];
  const a = { actionPayload: { tree }, entityChanges: [] };
  expect(apply(menu, op, a).menuTree).toMatchObject({ tagTree: tree });
  expect(() => apply(menu, { ...op, entityIds: ['projectTree'] }, a)).toThrow('REFERENCE');
});
const call = (name: keyof typeof queries, input: unknown = examples[name]) => {
  const q = queries[name];
  return q.execute(cursor, q.parse(input));
};
const expected: Record<keyof typeof queries, unknown> = {
  list_tasks: { items: [{ id: 't' }] },
  get_task: { title: 'Synthetic' },
  list_link_attachments: {total:0},
  list_issue_providers: {total:0},
  list_plugins: {total:0},
  get_plugin_storage_stats: {entries:0,plugins:0},
  list_reminders: {total:0},
  list_legacy_reminders: {total:0},
  search_tasks: { total: 1 },
  get_today: { total: 1 },
  get_inbox: { items: [{ id: 't' }] },
  get_overdue: { total: 0 },
  get_upcoming: { items: [{ id: 'b' }] },
  get_planner: { total: 1 },
  list_projects: { total: 1 },
  list_menu: {total:0},
  list_boards: { total: 0 },
  list_sections: { total: 0 },
  get_project: { main: 1, backlog: 1 },
  get_project_tasks: { items: [{ id: 't' }] },
  get_project_backlog: { items: [{ id: 'b' }] },
  list_tags: { total: 1 },
  get_tag: { title: 'Tag' },
  get_tasks_by_tag: { total: 1 },
  list_notes: { total: 1 },
  get_note: { content: 'Note' },
  search_notes: { total: 1 },
  list_recurring_tasks: { total: 1 },
  get_recurrence: { repeatEvery: 1 },
  list_habits: { total: 1 },
  get_habit: { title: 'Habit' },
  get_habit_history: { items: [{ value: 3 }] },
  get_habit_streak: { streak: 0 },
  list_archived_tasks: { total: 1 },
  get_archived_task: { title: 'Old' },
  search_archive: { total: 1 },
  get_time_spent: { ms: 1250 },
  get_worklog: { total: 3 },
  get_work_sessions: {total:0},
  get_daily_stats: { ms: 3750 },
  get_metric: {metric:null},
  get_task_settings: {misc:{startOfNextDayTime:'00:00'},tasks:{isMarkdownFormattingInNotesEnabled:true}},
  get_project_stats: { ms: 3750 },
  get_tag_stats: { ms: 2500 },
  sync_status: { tasks: 2 },
  get_last_sync: { seq: 1, receivedAt: 123 },
  sync_pull: { seq: 1 },
  validate_state: { valid: true },
  get_schema_version: { schemaVersion: 4 },
};
test.each(Object.keys(queries) as (keyof typeof queries)[])(
  '%s: result and invalid parameters',
  (name) => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 2, 1, 12));
      const result = call(name);
      expect(result).toMatchObject(expected[name] as object);
      expect(JSON.stringify(result)).not.toContain('MUST_NOT_LEAK');
      expect(() => call(name, { ...examples[name], unknown: true })).toThrow('INVALID_PARAMS');
    } finally {
      vi.useRealTimers();
    }
  },
);
test('pagination, dates, range, entity lookup', () => {
  expect(call('list_tasks', { limit: 1, offset: 1 })).toMatchObject({
    items: [{ id: 'b' }],
    total: 2,
  });
  expect(() => call('list_tasks', { limit: 101 })).toThrow('INVALID_PARAMS');
  expect(() => call('get_daily_stats', { date: '2026-02-29' })).toThrow('INVALID_PARAMS');
  expect(() => call('get_planner', { from: '2026-07-01', to: '2026-06-01' })).toThrow(
    'INVALID_PARAMS',
  );
  expect(() => call('get_project', { id: 'toString' })).toThrow('NOT_FOUND');
});
test('timed tasks use local logical days, including DST transition dates', () => {
  const c = structuredClone(cursor);
  const q = queries.get_planner;
  for (const [month, d] of [
    [2, 8],
    [10, 1],
  ]) {
    const date = `2026-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    c.state.globalConfig = { misc: { startOfNextDayTime: '04:00' } };
    const t = c.state.task.entities.t;
    delete t.dueDay;
    t.dueWithTime = new Date(2026, month, d, 1, 15).getTime();
    const args = q.parse({ from: date, to: date });
    expect(q.execute(c, args)).toMatchObject({ total: 0 });
    t.dueWithTime = new Date(2026, month, d, 12, 15).getTime();
    expect(q.execute(c, args)).toMatchObject({ total: 1 });
  }
});
test('rejects duplicate membership, cycles, and missing reciprocal references', () => {
  validate(state);
  const x = structuredClone(state);
  x.project.entities.INBOX_PROJECT.backlogTaskIds = ['t'];
  expect(() => validate(x)).toThrow('REFERENCE');
  const y = structuredClone(state);
  y.tag.entities.g.taskIds = [];
  expect(() => validate(y)).toThrow('REFERENCE');
  const cycle = structuredClone(state);
  cycle.project.entities.INBOX_PROJECT.taskIds = [];
  cycle.task.entities.t.parentId = 't';
  cycle.task.entities.t.subTaskIds = ['t'];
  expect(() => validate(cycle)).toThrow('HIERARCHY');
});
test('task update cannot target another id, change membership or escape the allowed actions', () => {
  const op = {
    actionType: '[Task Shared] updateTask',
    opType: 'UPD',
    entityType: 'TASK',
    entityId: 't',
  };
  const change = (id: string, changes: object) => ({
    actionPayload: { task: { id, changes } },
    entityChanges: [],
  });
  expect(() => apply(state, op, change('b', { title: 'test' }))).toThrow('REFERENCE');
  expect(() => apply(state, op, change('t', { projectId: 'elsewhere' }))).toThrow('DELTA');
  expect(() => apply(state, { ...op, opType: 'DEL' }, change('t', { isDone: true }))).toThrow(
    'UNSUPPORTED',
  );
  expect(apply(state, op, change('t', { title: 'new' })).task.entities.t.title).toBe('new');
  expect(state.task.entities.t.title).toBe('Synthetic');
});
test('secondary reducers update both sides of notes and apply absolute counter values', () => {
  let s = structuredClone(state);
  s.project.entities.INBOX_PROJECT.noteIds = ['n'];
  const replay = (
    actionType: string,
    entityType: string,
    entityId: string,
    opType: string,
    actionPayload: object,
  ) => {
    const next = apply(
      s,
      { actionType, entityId, entityType, opType },
      { actionPayload, entityChanges: [] },
    );
    validate(next);
    s = next;
  };
  const inbox = 'INBOX_PROJECT';
  replay('[Project] Add Project', 'PROJECT', 'p', 'CRT', {
    project: {
      id: 'p',
      title: 'New',
      taskIds: [],
      backlogTaskIds: [],
      noteIds: [],
    },
  });
  replay('[Project] Update Project', 'PROJECT', 'p', 'UPD', {
    project: { id: 'p', changes: { title: 'Renamed' } },
  });
  expect(s.project.entities.p.title).toBe('Renamed');
  for (const name of ['Archive', 'Unarchive', 'Complete', 'Reopen']) {
    replay(`[Project] ${name} Project`, 'PROJECT', 'p', 'UPD', {
      id: 'p',
      ...(name === 'Complete' && { doneOn: 123 }),
    });
    expect(!!s.project.entities.p.isArchived).toBe(['Archive', 'Complete'].includes(name));
  }
  const note = { id: 'm', content: 'One', projectId: inbox, isPinnedToToday: false };
  replay('[Note] Add Note', 'NOTE', 'm', 'CRT', { note });
  expect(s.project.entities[inbox].noteIds).toEqual(['m', 'n']);
  replay('[Note] Update Note', 'NOTE', 'm', 'UPD', {
    note: { id: 'm', changes: { content: 'Two' } },
  });
  expect(s.note?.entities.m.content).toBe('Two');
  replay('[Note] Move to other project', 'NOTE', 'm', 'UPD', {
    note: s.note?.entities.m,
    targetProjectId: 'p',
  });
  expect(s.project.entities.p.noteIds).toEqual(['m']);
  expect(s.project.entities[inbox].noteIds).toEqual(['n']);
  replay('[Note] Delete Note', 'NOTE', 'm', 'DEL', {
    id: 'm',
    projectId: 'p',
    isPinnedToToday: false,
  });
  expect(s.project.entities.p.noteIds).toEqual([]);
  expect(s.note?.entities.m).toBeUndefined();
  replay('[Tag] Add Tag', 'TAG', 'g2', 'CRT', { tag: { id: 'g2', title: 'Blue', taskIds: [] } });
  replay('[Tag] Update Tag', 'TAG', 'g2', 'UPD', { tag: { id: 'g2', changes: { title: 'Red' } } });
  expect(s.tag.entities.g2.title).toBe('Red');
  const repair = (id: string, taskIds: string[]) =>
    replay('[Tag] Update Tag', 'TAG', id, 'UPD', { tag: { id, changes: { taskIds } } });
  replay('[Tag] Add Tag', 'TAG', 'TODAY', 'CRT', { tag: { id: 'TODAY', title: 'Today', taskIds: [] } });
  const before = structuredClone(s.task);
  repair('TODAY', ['t']);
  expect(s.tag.entities.TODAY.taskIds).toEqual(['t']);
  expect(s.task).toEqual(before);
  expect(() => repair('TODAY', ['missing'])).toThrow('REFERENCE');
  expect(() => repair('TODAY', ['t', 't'])).toThrow('DELTA');
  expect(() => repair('g2', ['t'])).toThrow('DELTA');
  replay('[SimpleCounter] Add SimpleCounter', 'SIMPLE_COUNTER', 'h2', 'CRT', {
    simpleCounter: { id: 'h2', title: 'Count', countOnDay: {} },
  });
  const date = '2026-03-01';
  replay('[SimpleCounter] Set SimpleCounter Counter Today', 'SIMPLE_COUNTER', 'h2', 'UPD', {
    id: 'h2',
    today: date,
    newVal: 2,
  });
  expect(s.simpleCounter?.entities.h2.countOnDay[date]).toBe(2);
  replay('[Simple Counter] Set SimpleCounter Counter For Date', 'SIMPLE_COUNTER', 'h2', 'UPD', {
    id: 'h2',
    date,
    newVal: 3,
  });
  expect(s.simpleCounter?.entities.h2.countOnDay[date]).toBe(3);
  replay('[TaskRepeatCfg] Update TaskRepeatCfg', 'TASK_REPEAT_CFG', 'r', 'UPD', {
    taskRepeatCfg: { id: 'r', changes: { isPaused: true } },
  });
  expect(s.taskRepeatCfg?.entities.r.isPaused).toBe(true);
  expect(() => replay('[Project] Archive Project', 'PROJECT', 'p', 'UPD', { id: 'else' })).toThrow(
    'REFERENCE',
  );
});
test('upstream scheduling, deadline and project move keep parent and child together', () => {
  const s0 = fixture();
  let s = snapshot.parse({
    ...s0,
    tag: {
      ids: ['g', 'TODAY'],
      entities: { ...s0.tag.entities, TODAY: { id: 'TODAY', title: 'Today', taskIds: [] } },
    },
    section: { ids: [], entities: {} },
    planner: { days: {} },
    menuTree: { projectTree: [], tagTree: [] },
  });
  s.project.ids.push('p');
  s.project.entities.p = { id: 'p', title: 'Target', taskIds: [], backlogTaskIds: [] };
  const step = (name: string, a: object) => {
    const op = {
      actionType: `[Task Shared] ${name}`,
      entityType: 'TASK',
      opType: 'UPD',
      entityId: 't',
      entityIds: ['t'],
    };
    s = apply(s, op, { actionPayload: a, entityChanges: [] });
    validate(s);
  };
  const today = '2026-03-01';
  step('setDeadline', {
    taskId: 't',
    deadlineDay: '2026-03-05',
    autoPlanToday: today,
    autoPlanStartOfNextDayDiffMs: 0,
  });
  expect(s.task.entities.t.deadlineDay).toBe('2026-03-05');
  step('removeDeadline', { taskId: 't' });
  expect(s.task.entities.t.deadlineDay).toBeFalsy();
  for (const name of ['scheduleTaskWithTime', 'reScheduleTaskWithTime']) {
    const dueWithTime = Date.UTC(2027, 1, name === 'scheduleTaskWithTime' ? 2 : 3);
    step(name, { task: s.task.entities.t, dueWithTime, isMoveToBacklog: false });
    expect(s.task.entities.t.dueWithTime).toBe(dueWithTime);
  }
  step('unscheduleTask', { id: 't', today });
  expect(s.task.entities.t.dueWithTime).toBeFalsy();
  step('planTasksForToday', { taskIds: ['t'], today, startOfNextDayDiffMs: 0 });
  expect(s.task.entities.t.dueDay).toBe(today);
  expect(s.tag.entities.TODAY.taskIds).toContain('t');
  step('removeTasksFromTodayTag', { taskIds: ['t'] });
  // Upstream removes the ordering entry, not the due date (overdue transition).
  expect(s.tag.entities.TODAY.taskIds).not.toContain('t');
  expect(s.task.entities.t.dueDay).toBe(today);
  const child = { ...s.task.entities.t, id: 'c', tagIds: [], parentId: 't' };
  s = apply(
    s,
    { actionType: '[Task] Add SubTask', entityType: 'TASK', opType: 'CRT', entityId: 'c' },
    { actionPayload: { task: child, parentId: 't' }, entityChanges: [] },
  );
  validate(s);
  expect(() => step('moveToOtherProject', { task: child, targetProjectId: 'p' })).toThrow(
    'REFERENCE',
  );
  snapshot.parse(s);
  step('moveToOtherProject', { task: s.task.entities.t, targetProjectId: 'p' });
  expect(s.task.entities.c.projectId).toBe('p');
  expect(s.project.entities.p.taskIds).toEqual(['t']);
  const tree = [{ k: 'p', id: 'p' }];
  const result = apply(
    s,
    {
      actionType: '[MenuTree] Update Project Tree',
      entityType: 'MENU_TREE',
      opType: 'UPD',
      entityId: 'projectTree',
    },
    { actionPayload: { tree }, entityChanges: [] },
  );
  expect(result.menuTree).toMatchObject({ projectTree: tree });
});
