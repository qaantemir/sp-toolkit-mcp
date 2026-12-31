import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { apply, snapshot, validate, type State } from '../src/state';
import { applyUndo as replay, undoTypes } from '../src/undo';
import * as pinned from '../vendor/reducers.js';
import { group } from './examples';

const day = '2026-03-01';
const later = '2026-03-02';
const now = Date.UTC(2026, 2, 4, 12);
const type = '[Task Shared] restoreDeletedTask';
const op = { actionType: type, entityType: 'TASK', opType: 'UPD', entityId: 'x', timestamp: 90 };
const body = (actionPayload: object) => ({ actionPayload, entityChanges: [] });
const task = (id: string, extra: object = {}) => ({
  id, title: id, projectId: 'p', created: 1, modified: 8, notes: 'kept',
  timeSpent: 12, timeSpentOnDay: { [day]: 12 }, timeEstimate: 30, isDone: false,
  tagIds: [] as string[], subTaskIds: [] as string[], attachments: [], ...extra,
});
const projectContext = {
  projectId: 'p', taskIdsForProject: ['gone', 'x', 'parent'], taskIdsForProjectBacklog: ['b'],
};
const root = (t = task('x')) => ({
  task: { ...t, subTasks: [] }, projectContext, tagTaskIdMap: {}, deletedTaskEntities: { [t.id]: t },
});
const parentContext = { parentTaskId: 'parent', subTaskIds: ['gone', 'x', 'second'] };
const child = (extra: object = {}) => {
  const t = { ...task('x', extra), parentId: 'parent', subTasks: [] };
  return { task: t, parentContext, tagTaskIdMap: {}, deletedTaskEntities: { x: t } };
};
const branch = () => {
  const c = task('c', { parentId: 'x', tagIds: ['g', 'h'], dueDay: later, priority: 'high' });
  const d = task('d', { parentId: 'x', isDone: true, doneOn: 10, timeSpent: 0, timeSpentOnDay: {} });
  const x = {
    ...task('x', { _hideSubTasksMode: 1, timeEstimate: 18, tagIds: ['g'], dueDay: day }),
    subTaskIds: ['c', 'd'], subTasks: [c, d],
  };
  return {
    task: x, deletedTaskEntities: { x, c, d },
    projectContext: { ...projectContext, taskIdsForProject: ['parent'], taskIdsForProjectBacklog: ['gone', 'b', 'x'] },
    tagTaskIdMap: { g: ['c', 'gone', 'x'], h: ['c'], TODAY: ['gone', 'x'] },
  };
};
function base() {
  return snapshot.parse({
    task: { ...group(
      task('new', { tagIds: ['g'] }), task('b', { tagIds: ['g'] }),
      task('parent', { subTaskIds: ['first', 'second'], timeSpent: 24, timeSpentOnDay: { [day]: 24 } }),
      task('first', { parentId: 'parent', isDone: true, doneOn: 7 }),
      task('second', { parentId: 'parent', timeEstimate: 4 }),
    ), currentTaskId: 'b' },
    project: group({ id: 'p', title: 'P', taskIds: ['new', 'parent'], backlogTaskIds: ['b'] }),
    tag: group(
      { id: 'TODAY', title: 'Today', taskIds: ['new', 'b'] },
      { id: 'g', title: 'G', taskIds: ['new', 'b'] }, { id: 'h', title: 'H', taskIds: [] },
    ),
    planner: { days: { [later]: ['b'] } },
    section: group({ id: 's', title: 'Focus', contextId: 'p', contextType: 'PROJECT', taskIds: ['new'] }),
    taskRepeatCfg: group({ id: 'r', title: 'Series', lastTaskCreationDay: later }),
    archiveYoung: { task: group(task('young')) }, archiveOld: { task: group(task('old')) },
    timeTracking: { project: { p: { [day]: { s: 7, e: 9 } } }, tag: {} },
    extra: { preserved: ['new'] },
  });
}
function added(s: State, ...rows: ReturnType<typeof task>[]) {
  const expected = structuredClone(s);
  for (const t of rows) {
    expected.task.ids.push(t.id);
    expected.task.entities[t.id] = { ...t, modified: now };
  }
  return expected;
}
function restoredBranch(s: State, a: ReturnType<typeof branch>) {
  const { x, c, d } = a.deletedTaskEntities;
  const expected = added(s, x, c, d);
  expected.project.entities.p.backlogTaskIds = ['b', 'x'];
  expected.tag.entities.g.taskIds = ['c', 'new', 'b', 'x'];
  expected.tag.entities.h.taskIds = ['c'];
  expected.tag.entities.TODAY.taskIds = ['new', 'x', 'b'];
  return expected;
}

beforeEach(() => { vi.useFakeTimers({ now }); });
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('delete → undo: restore a leaf at its captured index, retain later edits and do not restart tracking', () => {
  const s = base();
  const t = { ...task('x'), subTasks: [] };
  s.task.entities.x = t;
  s.task.ids.push('x');
  s.task.currentTaskId = 'x';
  s.project.entities.p.taskIds = ['new', 'x', 'parent'];
  const deleted = apply(s, { ...op, opType: 'DEL', actionType: '[Task Shared] deleteTask' }, body({ task: t }));
  deleted.project.entities.p.taskIds = ['parent', 'new'];
  const payload = body({ ...root(t), projectContext: { ...projectContext, taskIdsForProject: ['new', 'x', 'parent'] } });
  const before = structuredClone({ deleted, payload });
  const expected = added(deleted, t);
  expected.project.entities.p.taskIds = ['parent', 'x', 'new'];
  const next = replay(deleted, op, payload);
  validate(next);
  expect(next).toStrictEqual(expected);
  expect(next.task.currentTaskId).toBeNull();
  expect({ deleted, payload }).toStrictEqual(before);
  expect(() => replay(next, op, payload)).toThrow('CONFLICT');
});

test('a tree uses one wire ID, dictionary order, clamped backlog and per-tag positions; Planner retains its slots', () => {
  const s = base();
  s.planner = { days: { [later]: ['b', 'c'] } };
  const a = branch();
  const expected = restoredBranch(s, a);
  const before = structuredClone({ s, a });
  const next = replay(s, { ...op, entityIds: ['x'] }, body(a));
  expect(next).toStrictEqual(expected);
  expect({ s, a }).toStrictEqual(before);
  expect(next.task.entities.x.subTasks).toStrictEqual(a.task.subTasks);
  expect(next.task.entities.c.modified).toBe(now);
  expect(next.task.entities.x.modified).not.toBe(op.timestamp);
});

test('restore a child between new siblings; estimate excludes completed and over-budget work', () => {
  const s = base();
  Object.assign(s.task.entities.parent, {
    repeatCfgId: 'r', timeSpentOnDay: { [day]: 24, [later]: 33 }, timeSpent: 57,
  });
  const a = child({ timeSpentOnDay: { [day]: 10, [later]: 2 }, tagIds: ['g'] });
  const expected = added(s, a.task);
  Object.assign(expected.task.entities.parent, {
    subTaskIds: ['first', 'x', 'second'], timeSpentOnDay: { [day]: 34, [later]: 33 },
    timeSpent: 67, timeEstimate: 18,
  });
  expected.tag.entities.g.taskIds = ['x', 'new', 'b'];
  expect(replay(s, op, body({ ...a, tagTaskIdMap: { g: ['x'] } }))).toStrictEqual(expected);
});

test.each([0, 17])('restoring the only child never double-counts retained time (%i)', (spent) => {
  const s = base();
  s.task = group(task('parent', {
    subTaskIds: [], timeSpent: spent, timeSpentOnDay: { [day]: spent, [later]: 0 },
  }));
  s.project.entities.p.taskIds = ['parent'];
  s.project.entities.p.backlogTaskIds = [];
  s.tag = group();
  s.section = group();
  const a = child();
  const expected = added(s, a.task);
  const total = Math.max(12, spent);
  Object.assign(expected.task.entities.parent, {
    subTaskIds: ['x'], timeSpent: total, timeSpentOnDay: { [day]: total }, timeEstimate: 18,
  });
  expect(replay(s, op, body(a))).toStrictEqual(expected);
});

test('ICAL removes only the restored provider/event pairs, including children and the last dismissal', () => {
  const s = base();
  s.issueProvider = group(...['cal', 'other'].map((id) => ({ id, issueProviderKey: 'ICAL', isEnabled: true })));
  s.task.dismissedCalendarAutoImportEventIdsByProvider = { cal: ['event', 'kept'], other: ['event'] };
  const a = branch();
  const { c, d } = a.deletedTaskEntities;
  Object.assign(c, { issueType: 'ICAL', issueProviderId: 'cal', issueId: 'event' });
  Object.assign(d, { issueType: 'ICAL', issueProviderId: 'other', issueId: 'event', dueWithTime: 50, remindAt: 45 });
  const expected = restoredBranch(s, a);
  expected.task.dismissedCalendarAutoImportEventIdsByProvider = { cal: ['kept'] };
  const before = structuredClone(s);
  expect(replay(s, op, body(a))).toStrictEqual(expected);
  expect(s).toStrictEqual(before);
  delete s.task.dismissedCalendarAutoImportEventIdsByProvider;
  delete expected.task.dismissedCalendarAutoImportEventIdsByProvider;
  expect(replay(s, op, body(a))).toStrictEqual(expected);
  s.issueProvider = group({ id: 'cal', issueProviderKey: 'JIRA', isEnabled: true });
  expect(() => replay(s, op, body(a))).toThrow('REFERENCE');
});

test('restore an existing rescheduled occurrence without advancing the cursor or recreating a skipped day', () => {
  const s = base();
  const t = task(`rpt_r_${day}`, { repeatCfgId: 'r', dueDay: later });
  const payload = body({ ...root(t), task: t, projectContext: { ...projectContext, taskIdsForProject: [t.id] } });
  const run = () => replay(s, { ...op, entityId: t.id }, payload);
  const expected = added(s, t);
  expected.project.entities.p.taskIds = [t.id, 'new', 'parent'];
  expect(run()).toStrictEqual(expected);
  s.taskRepeatCfg!.entities.r.deletedInstanceDates = [day];
  expect(run).toThrow('CONFLICT');
  s.taskRepeatCfg!.entities.r.deletedInstanceDates = [];
  Object.assign(s.archiveOld!.task.entities.old, { created: new Date(`${day}T12:00:00`).getTime(), repeatCfgId: 'r' });
  expect(run).toThrow('CONFLICT');
  delete s.taskRepeatCfg;
  expect(run).toThrow('REFERENCE');
});

test('rejects mismatched metadata, aliases, side effects and unsafe dictionary keys', () => {
  const a = branch();
  const payload = body(a);
  expect(undoTypes).toStrictEqual([type]);
  for (const patch of [
    { actionType: '[Task Shared] restoreTask' }, { opType: 'DEL' }, { opType: 'CRT' }, { entityType: 'PROJECT' },
  ]) expect(() => replay(base(), { ...op, ...patch }, payload)).toThrow('UNSUPPORTED');
  for (const patch of [
    { entityId: undefined }, { entityId: 'c' }, { entityIds: [] }, { entityIds: ['x', 'c'] }, { entityIds: ['c'] },
  ]) expect(() => replay(base(), { ...op, ...patch }, payload)).toThrow('REFERENCE');
  for (const bad of [
    null, a, { ...payload, extra: 1 }, { ...payload, entityChanges: [{}] },
    body({ ...a, type }), body({ ...a, meta: {} }), body({ ...a, clearedFields: [] }),
    body({ ...a, task: { ...a.task, unknown: true } }), body({ ...a, deletedTaskEntities: { x: null } }),
    body({ ...a, tagTaskIdMap: { ['__proto__']: ['x'] } }),
    body({ ...a, deletedTaskEntities: { ...a.deletedTaskEntities, constructor: a.task } }),
    body({ ...a, task: { ...a.task, subTaskIds: ['c', 'c'] } }),
    body({ ...a, projectContext: { ...projectContext, taskIdsForProject: ['x', 'x'] } }),
  ]) expect(() => replay(base(), op, bad)).toThrow('DELTA');
  for (const k of ['', ' ', 'x ', 'undefined', 'null', 'toString', 'prototype', '__proto__', 'x'.repeat(256)])
    expect(() => replay(base(), { ...op, entityId: k }, body(root(task(k))))).toThrow('DELTA');
});

test('invalid family, stale copy or contradictory project/tag capture fails before reduction', () => {
  const a = branch();
  const { x, c, d } = a.deletedTaskEntities;
  const spy = vi.spyOn(pinned, 'reduce');
  for (const deletedTaskEntities of [
    {}, { x, c }, { x, c, d, other: task('other') }, { x, c, d: { ...d, title: 'different' } },
    { x: { ...x, notes: 'different' }, c, d }, { x, d, other: c },
  ]) expect(() => replay(base(), op, body({ ...a, deletedTaskEntities }))).toThrow('HIERARCHY');
  for (const patch of [{ parentId: 'new' }, { projectId: 'q' }, { id: 'x' }]) {
    const invalid = branch();
    Object.assign(invalid.deletedTaskEntities.c, patch);
    expect(() => replay(base(), op, body(invalid))).toThrow('HIERARCHY');
  }
  for (const patch of [
    { parentContext }, { projectContext: undefined }, { projectContext: { ...projectContext, projectId: 'q' } },
    { projectContext: { ...projectContext, taskIdsForProject: [] } },
    { projectContext: { ...projectContext, taskIdsForProjectBacklog: ['x'] } },
    { projectContext: { ...projectContext, taskIdsForProjectBacklog: ['d'] } },
    { tagTaskIdMap: {} }, { tagTaskIdMap: { ...a.tagTaskIdMap, TODAY: ['b'] } },
    { tagTaskIdMap: { ...a.tagTaskIdMap, h: ['c', 'd'] } },
    { tagTaskIdMap: { ...a.tagTaskIdMap, unknown: ['x'] } },
  ]) expect(() => replay(base(), op, body({ ...a, ...patch }))).toThrow('REFERENCE');
  expect(spy).not.toHaveBeenCalled();
});

test('rejects ambiguous parent, missing time, incomplete state, existing and archived family members', () => {
  for (const patch of [
    { projectContext }, { parentContext: undefined }, { parentContext: { ...parentContext, parentTaskId: 'new' } },
    { parentContext: { ...parentContext, subTaskIds: [] } },
    { parentContext: { ...parentContext, subTaskIds: ['parent', 'x'] } },
  ]) expect(() => replay(base(), op, body({ ...child(), ...patch }))).toThrow('HIERARCHY');
  const s = base();
  delete s.task.entities.first.timeSpent;
  expect(() => replay(s, op, body(child()))).toThrow('MISSING_TIME');
  const wrongParent = child();
  wrongParent.parentContext = { parentTaskId: 'first', subTaskIds: ['x'] };
  wrongParent.task.parentId = 'first';
  expect(() => replay(base(), op, body(wrongParent))).toThrow('HIERARCHY');
  expect(() => replay(base(), op, body(child({ repeatCfgId: 'r' })))).toThrow('REFERENCE');
  const invalidChild = branch();
  Object.assign(invalidChild.deletedTaskEntities.c, { repeatCfgId: 'r' });
  expect(() => replay(base(), op, body(invalidChild))).toThrow('UNSUPPORTED');
  for (const key of ['archiveYoung', 'archiveOld'] as const) {
    const state = base();
    state[key]!.task = group(task('c'));
    expect(() => replay(state, op, body(branch()))).toThrow('CONFLICT');
    state[key]!.task = group(task('other', { subTaskIds: ['c'] }));
    expect(() => replay(state, op, body(branch()))).toThrow('HIERARCHY');
    delete state[key];
    expect(() => replay(state, op, body(branch()))).toThrow('MISSING_SLICE');
  }
  const other = base();
  other.planner = { days: { [day]: ['c'] } };
  expect(() => replay(other, op, body(branch()))).toThrow('REFERENCE');
  other.task.currentTaskId = 'c';
  expect(() => replay(other, op, body(branch()))).toThrow('CONFLICT');
  expect(() => replay(base(), { ...op, entityId: 'new' }, body(root(task('new'))))).toThrow('CONFLICT');
});

test('malformed dates, ambiguous links and inconsistent time are rejected, including parent undercounts', () => {
  const run = (extra: object) => replay(base(), op, body(root(task('x', extra))));
  for (const extra of [
    { created: -1 }, { timeSpentOnDay: { [day]: -1 } }, { timeEstimate: 0.5 }, { dueDay: '2026-02-30' },
    { issueType: 'JIRA' }, { isDone: 1 }, { subTaskIds: ['prototype'] },
  ]) expect(() => run(extra)).toThrow('DELTA');
  for (const extra of [
    { projectId: 'gone' }, { dueDay: day, dueWithTime: 0 }, { deadlineDay: day, deadlineWithTime: 42 },
    { tagIds: ['TODAY'] }, { remindAt: 0 }, { deadlineRemindAt: 5 },
    { attachments: [{ id: 'a', type: 'LINK' }, { id: 'a', type: 'NOTE' }] },
  ]) expect(() => run(extra)).toThrow('REFERENCE');
  expect(() => run({ issueProviderId: 'gone', issueId: 'event', issueType: 'ICAL' })).toThrow('SNAPSHOT');
  expect(() => run({ timeSpent: 13 })).toThrow('RANGE');
  const a = branch();
  a.task.timeSpent = a.task.timeSpentOnDay[day] = 9;
  expect(() => replay(base(), op, body(a))).toThrow('RANGE');
  const s = base();
  s.task.entities.first.isDone = false;
  s.task.entities.first.timeEstimate = Number.MAX_SAFE_INTEGER;
  expect(() => replay(s, op, body(child()))).toThrow('RANGE');
});

test('checks the complete reducer result, modification clocks and redacts reducer exceptions', () => {
  const original = pinned.reduce;
  const spy = vi.spyOn(pinned, 'reduce');
  const run = () => replay(base(), op, body(branch()));
  spy.mockImplementationOnce((s) => s);
  expect(run).toThrow(/^REDUCER$/);
  spy.mockImplementationOnce(() => { throw Error('private data'); });
  expect(run).toThrow(/^REDUCER$/);
  spy.mockImplementationOnce((s, a) => ({ ...original(s, a), extra: {} }));
  expect(run).toThrow(/^REDUCER$/);
  spy.mockImplementationOnce((s, a) => ({ ...original(s, a), tag: s.tag }));
  expect(run).toThrow(/^REDUCER$/);
  for (const patch of [{ modified: now - 1 }, { modified: now + 1 }, { notes: 'other' }]) {
    spy.mockImplementationOnce((s, a) => {
      const next = original(s, a);
      Object.assign(next.tasks.entities.c, patch);
      return next;
    });
    expect(run).toThrow(/^REDUCER$/);
  }
});
