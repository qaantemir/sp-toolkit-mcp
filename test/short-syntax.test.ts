import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { applyShortSyntax as replay, shortSyntaxTypes } from '../src/short-syntax';
import { snapshot, validate, type State } from '../src/state';
import * as pinned from '../vendor/reducers.js';
import { group } from './examples';

const type = '[Task Shared] applyShortSyntax';
const yesterday = '2026-03-03';
const today = '2026-03-04';
const tomorrow = '2026-03-05';
const now = new Date(2026, 2, 5, 2).getTime();
const noon = new Date(2026, 2, 5, 12).getTime();
const auto = { autoPlanToday: today, autoPlanStartOfNextDayDiffMs: 4 * 3_600_000 };
const task = (id: string, extra: object = {}) => ({
  id, title: id, projectId: 'p', tagIds: [], subTaskIds: [], attachments: [],
  timeSpent: 0, timeSpentOnDay: {}, timeEstimate: 0, isDone: false, modified: 8, ...extra,
});
const base = snapshot.parse({
  task: group(
    task('a', { title: 'Call #new +Q 1h p1', tagIds: ['old', 'keep'], privateField: 17 }),
    task('b', { projectId: 'q', tagIds: ['new', 'keep'], dueDay: tomorrow }),
    task('c', { dueDay: today, tagIds: ['old'] }),
    task('root', { subTaskIds: ['kid', 'done'], timeSpentOnDay: { [yesterday]: 12, [today]: 3 }, timeSpent: 15 }),
    task('kid', { parentId: 'root', timeSpentOnDay: { [yesterday]: 7, [today]: 3 }, timeSpent: 10 }),
    task('done', { parentId: 'root', isDone: true, timeEstimate: 100 }),
  ),
  project: group(
    { id: 'p', title: 'P', taskIds: ['root', 'c'], backlogTaskIds: ['a'] },
    { id: 'q', title: 'Q', taskIds: ['b'], backlogTaskIds: [] },
  ),
  tag: group(
    { id: 'old', title: 'Old', taskIds: ['c', 'a'] },
    { id: 'keep', title: 'Keep', taskIds: ['b', 'a'] },
    { id: 'new', title: 'New', taskIds: ['b'] },
    { id: 'TODAY', title: 'Today', taskIds: ['c'] },
  ),
  globalConfig: { misc: { startOfNextDayTime: '04:00' } },
  planner: { days: { [tomorrow]: ['b'] }, keep: 3 },
  section: group({ id: 's', title: 'S', contextType: 'PROJECT', contextId: 'p', taskIds: ['c'] }),
  archiveYoung: { task: group(task('archived')) },
  archiveOld: { task: group() },
  extra: { untouched: true },
});
const op = (entityId: string) => ({
  actionType: type, entityType: 'TASK', opType: 'UPD', entityId, timestamp: 1,
});
const body = (task: object, taskChanges: object, extra: object = {}) => ({
  actionPayload: { task, taskChanges, ...extra }, entityChanges: [],
});
function check(s: State, key: string, changes: object, extra: object, expected: State) {
  const before = structuredClone(s);
  const wire = JSON.parse(JSON.stringify(body(s.task.entities[key], changes, extra)));
  const next = replay(s, op(key), wire);
  validate(next);
  expect(next).toStrictEqual(expected);
  expect(s).toStrictEqual(before);
  return next;
}

beforeEach(() => { vi.useFakeTimers({ now }); });
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test.each([undefined, true, false])('one edit updates backlog, project, tags and planner; bottom=%s', (bottom) => {
  const expected = structuredClone(base);
  const changes = { title: 'Call', tagIds: ['keep', 'new'], timeEstimate: 3_600_000, priority: 3 };
  Object.assign(expected.task.entities.a, changes, {
    projectId: 'q', dueDay: tomorrow, dueWithTime: undefined, remindAt: undefined, hasPlannedTime: false,
  });
  expected.project.entities.p.backlogTaskIds = [];
  expected.project.entities.q.taskIds = bottom === false ? ['a', 'b'] : ['b', 'a'];
  expected.tag.entities.old.taskIds = ['c'];
  expected.tag.entities.new.taskIds = bottom ? ['b', 'a'] : ['a', 'b'];
  expected.planner = { days: { [tomorrow]: bottom ? ['b', 'a'] : ['a', 'b'] }, keep: 3 };
  const extra = {
    targetProjectId: 'q', isAddToBottom: bottom, schedulingInfo: { day: tomorrow, isAddToTop: bottom === false },
  };
  const patch = { ...changes, dueDay: null, dueWithTime: noon, hasPlannedTime: false };
  const next = check(base, 'a', patch, extra, expected);
  expect(() => replay(next, op('a'), body(base.task.entities.a, patch, extra))).toThrow('REFERENCE');
});

test('a project move carries exactly the declared children and only lists the root', () => {
  const expected = structuredClone(base);
  for (const k of ['root', 'kid', 'done']) expected.task.entities[k].projectId = 'q';
  expected.project.entities.p.taskIds = ['c'];
  expected.project.entities.q.taskIds = ['b', 'root'];
  check(base, 'root', {}, { targetProjectId: 'q' }, expected);
});

test('absolute time merges one day, preserves own parent time and recomputes remaining work only on estimate', () => {
  const expected = structuredClone(base);
  Object.assign(expected.task.entities.kid, {
    timeSpentOnDay: { [yesterday]: 7, [today]: 10 }, timeSpent: 17, timeEstimate: 40,
  });
  Object.assign(expected.task.entities.root, {
    timeSpentOnDay: { [yesterday]: 12, [today]: 10 }, timeSpent: 22, timeEstimate: 23,
  });
  const next = check(base, 'kid', { timeSpentOnDay: { [today]: 10 }, timeEstimate: 40 }, {}, expected);
  Object.assign(expected.task.entities.kid, { timeSpentOnDay: { [yesterday]: 7, [today]: 0 }, timeSpent: 7 });
  Object.assign(expected.task.entities.root, { timeSpentOnDay: { [yesterday]: 12 }, timeSpent: 12 });
  check(next, 'kid', { timeSpentOnDay: { [yesterday]: 7, [today]: 0 } }, {}, expected);
});

test('pre-edit task ignores only device-local modified and JSON-omitted clears; remote meta is reconstructed', () => {
  expect(shortSyntaxTypes).toEqual([type]);
  const s = structuredClone(base);
  s.task.entities.a.dueDay = undefined;
  const copy = { ...base.task.entities.a, modified: 47 };
  const expected = structuredClone(s);
  expected.task.entities.a.title = 'New';
  const spy = vi.spyOn(pinned, 'reduce');
  const meta = { ...op('a'), entityIds: ['a'] };
  expect(replay(s, meta, body(copy, { title: 'New' }))).toStrictEqual(expected);
  expect(spy).toHaveBeenCalledTimes(1);
  expect(spy.mock.calls[0][1].meta).toStrictEqual({
    entityType: 'TASK', entityId: 'a', entityIds: ['a'], opType: 'UPD', isPersistent: true, isRemote: true,
  });
});

test('all-day Today is the local logical day; remove old Planner card, time and reminder', () => {
  const expected = structuredClone(base);
  Object.assign(expected.task.entities.b, { dueDay: today, dueWithTime: undefined, remindAt: undefined });
  expected.tag.entities.TODAY.taskIds = ['b', 'c'];
  expected.planner = { days: { [tomorrow]: [] }, keep: 3 };
  const next = check(base, 'b', {}, { schedulingInfo: { day: today, isAddToTop: true } }, expected);
  Object.assign(next.task.entities.a, { dueWithTime: now, remindAt: now - 60_000 });
  Object.assign(expected.task.entities.a, { dueDay: today, dueWithTime: undefined, remindAt: undefined });
  expected.tag.entities.TODAY.taskIds = ['b', 'c', 'a'];
  check(next, 'a', {}, { schedulingInfo: { day: today } }, expected);
});

test('a cold replay on the other side of the receiver day boundary routes the same day to Today', () => {
  const expected = structuredClone(base);
  const schedule = { schedulingInfo: { day: tomorrow } };
  Object.assign(expected.task.entities.a, { dueDay: tomorrow, dueWithTime: undefined, remindAt: undefined });
  expected.planner = { days: { [tomorrow]: ['a', 'b'] }, keep: 3 };
  check(base, 'a', {}, schedule, expected);
  vi.setSystemTime(noon);
  expected.planner = base.planner;
  expected.tag.entities.TODAY.taskIds = ['c', 'a'];
  check(base, 'a', {}, schedule, expected);
});

test('timed issue import respects the day boundary, keeps an omitted reminder and never attaches TODAY', () => {
  const s = structuredClone(base);
  s.task.entities.a.issueId = 'issue';
  const expected = structuredClone(s);
  const remindAt = now - 300_000;
  Object.assign(expected.task.entities.a, { dueDay: undefined, dueWithTime: now, remindAt });
  expected.tag.entities.TODAY.taskIds = ['c', 'a'];
  const next = check(s, 'a', { dueDay: null, dueWithTime: now }, {
    isIndirectDateChange: true, isAddToBottom: true,
    schedulingInfo: { dueWithTime: now, remindAt, isMoveToBacklog: false },
  }, expected);
  expected.task.entities.a.dueWithTime = noon;
  expected.tag.entities.TODAY.taskIds = ['c'];
  check(next, 'a', {}, { schedulingInfo: { dueWithTime: noon, remindAt: null } }, expected);
});

test('deadline uses captured day, clears old reminder and auto-plans before an explicit schedule', () => {
  const s = structuredClone(base);
  Object.assign(s.task.entities.a, {
    deadlineDay: tomorrow, deadlineRemindAt: noon, dueWithTime: now - 86_400_000, remindAt: now - 86_400_000,
  });
  const expected = structuredClone(s);
  const changes = { deadlineDay: null, deadlineWithTime: now };
  Object.assign(expected.task.entities.a, changes, {
    deadlineRemindAt: undefined, dueDay: today, dueWithTime: undefined, remindAt: undefined,
  });
  expected.tag.entities.TODAY.taskIds = ['a', 'c'];
  vi.setSystemTime(new Date(2040, 0, 1));
  check(s, 'a', changes, auto, expected);
  expected.task.entities.a.dueDay = tomorrow;
  expected.tag.entities.TODAY.taskIds = ['c'];
  expected.planner = { days: { [tomorrow]: ['a', 'b'] }, keep: 3 };
  check(s, 'a', changes, { ...auto, schedulingInfo: { day: tomorrow } }, expected);
});

test('a parent in Today or an existing future plan suppresses automatic scheduling', () => {
  const s = structuredClone(base);
  s.tag.entities.TODAY.taskIds = ['c', 'root'];
  for (const k of ['kid', 'b']) {
    const expected = structuredClone(s);
    Object.assign(expected.task.entities[k], { deadlineDay: today, deadlineWithTime: null, deadlineRemindAt: undefined });
    check(s, k, { deadlineDay: today, deadlineWithTime: null }, auto, expected);
  }
});

test('only append safe HTTPS links, never replace an attachment or reuse an id or path', () => {
  const first = { id: 'one', type: 'LINK', path: 'https://example.org/one', icon: 'bookmark', title: 'one' };
  const second = { ...first, id: 'two', path: 'https://example.org/two', title: 'two' };
  const s = structuredClone(base);
  s.task.entities.a.attachments = [first];
  const expected = structuredClone(s);
  expected.task.entities.a.attachments = [first, second];
  check(s, 'a', { attachments: [first, second] }, {}, expected);
  for (const attachments of [
    [second], [second, first], [first, { ...second, id: 'one' }], [first, { ...second, path: first.path }],
    [first, { ...second, type: 'COMMAND' }], [first, { ...second, path: 'file:///local' }],
    [first, { ...second, path: 'https://example.org/?token=test' }],
  ]) expect(() => replay(s, op('a'), body(s.task.entities.a, { attachments }))).toThrow();
});

test('reject forged metadata, hidden changes, stale copies and non-wire fields before reducing', () => {
  const spy = vi.spyOn(pinned, 'reduce');
  const t = base.task.entities.a;
  const patch = { title: 'ok' };
  const payload = body(t, patch);
  for (const invalid of [{ actionType: 'applyShortSyntax' }, { entityType: 'TAG' }, { opType: 'MOV' }])
    expect(() => replay(base, { ...op('a'), ...invalid }, payload)).toThrow('UNSUPPORTED');
  for (const invalid of [{ entityId: undefined }, { entityId: 'b' }, { entityIds: [] }, { entityIds: ['b'] },
    { entityIds: ['a', 'a'] }, { entityIds: ['a', 'b'] }])
    expect(() => replay(base, { ...op('a'), ...invalid }, payload)).toThrow('REFERENCE');
  for (const invalid of [null, payload.actionPayload, { ...payload, entityChanges: [{}] }, { ...payload, hidden: true },
    body(t, patch, { type }), body(t, patch, { meta: {} }), body(t, patch, { clearedFields: ['notes'] }),
    body(t, patch, { isAddToBottom: 1 }), body(t, patch, { targetProjectId: 'constructor' }),
    body(t, patch, { isIndirectDateChange: true }), body({ ...t, id: 'prototype' }, patch),
  ]) expect(() => replay(base, op('a'), invalid)).toThrow();
  for (const changes of [
    {}, { title: '  ' }, { title: 'x', priority: undefined }, { id: 'b' }, { parentId: 'root' },
    { subTaskIds: ['c'] }, { projectId: 'q' }, { notes: 'x' }, { priority: 4 }, { timeEstimate: -1 },
    { isDone: true }, { modified: now }, { timeSpent: 5 }, { tagIds: ['old', 'old'] }, { tagIds: ['__proto__'] },
    { timeSpentOnDay: {} }, { timeSpentOnDay: { '2026-02-29': 4 } }, { timeSpentOnDay: { [today]: -1 } },
    { timeSpentOnDay: JSON.parse('{"__proto__":8,"2026-03-05":5}') },
  ]) expect(() => replay(base, op('a'), body(t, changes))).toThrow('DELTA');
  for (const stale of [{ title: 'stale' }, { tagIds: [] }, { projectId: 'q' }, { parentId: 'root' },
    { subTaskIds: ['b'] }, { privateField: 18 }, { timeSpentOnDay: { [today]: 1 } }])
    expect(() => replay(base, op('a'), body({ ...t, ...stale }, patch))).toThrow('REFERENCE');
  for (const k of ['missing', 'archived'])
    expect(() => replay(base, op(k), body(task(k), patch))).toThrow('REFERENCE');
  expect(spy).not.toHaveBeenCalled();
});

test('reject orphaned sections, unsafe moves, missing lists, invalid totals and reserved tags', () => {
  const before = structuredClone(base);
  const move = (s: State, k: string, targetProjectId = 'q') =>
    replay(s, op(k), body(s.task.entities[k], {}, { targetProjectId }));
  for (const k of ['kid', 'c']) expect(() => move(base, k)).toThrow();
  for (const k of ['p', 'missing']) expect(() => move(base, 'a', k)).toThrow('REFERENCE');
  for (const field of ['issueId', 'repeatCfgId']) {
    const s = structuredClone(base);
    s.task.entities.kid[field] = 'linked';
    expect(() => move(s, 'root')).toThrow('UNSUPPORTED');
  }
  const s = structuredClone(base);
  delete s.project.entities.q.backlogTaskIds;
  expect(() => move(s, 'a')).toThrow('REFERENCE');
  delete s.tag.entities.new.taskIds;
  for (const k of ['new', 'missing', 'TODAY', 'EM_IMPORTANT', 'EM_URGENT', 'KANBAN_IN_PROGRESS'])
    expect(() => replay(s, op('a'), body(s.task.entities.a, { tagIds: [k] }))).toThrow();
  expect(() => replay(base, op('root'), body(base.task.entities.root, { timeEstimate: 0 }))).toThrow('HIERARCHY');
  for (const timeSpentOnDay of [{ [today]: 2, [yesterday]: 1 }, { [today]: Number.MAX_SAFE_INTEGER }])
    expect(() => replay(base, op('kid'), body(base.task.entities.kid, { timeSpentOnDay }))).toThrow();
  expect(base).toStrictEqual(before);
});

test('reject incomplete or contradictory planning, including a timed plan stranding an existing card', () => {
  const t = base.task.entities.a;
  for (const schedulingInfo of [{}, { day: '2026-02-30' }, { day: today, dueWithTime: now },
    { day: today, remindAt: now }, { dueWithTime: 0 }, { dueWithTime: now, isMoveToBacklog: true },
    { dueWithTime: now, remindAt: noon }, { dueWithTime: Number.MAX_SAFE_INTEGER }])
    expect(() => replay(base, op('a'), body(t, {}, { schedulingInfo }))).toThrow();
  for (const invalid of [
    body(t, { dueWithTime: now }), body(t, { deadlineDay: today, deadlineWithTime: now }),
    body(t, { deadlineDay: null }), body(t, { deadlineDay: tomorrow }, auto),
    body(t, { deadlineDay: today }, { autoPlanToday: today }),
    body(t, { deadlineDay: today }, { ...auto, autoPlanStartOfNextDayDiffMs: 1 }),
    body(t, { hasPlannedTime: false }), body(t, { dueWithTime: now, dueDay: null }, { schedulingInfo: { dueWithTime: noon } }),
    body(t, { dueWithTime: noon, dueDay: null, hasPlannedTime: false }, { schedulingInfo: { day: today } }),
    body(t, {}, { schedulingInfo: { day: today, isAddToTop: true }, isAddToBottom: true }),
  ]) expect(() => replay(base, op('a'), invalid)).toThrow('DELTA');
  const timed = { schedulingInfo: { dueWithTime: now } };
  expect(() => replay(base, op('b'), body(base.task.entities.b, {}, timed))).toThrow('UNSUPPORTED');
  const s = structuredClone(base);
  delete s.planner;
  expect(() => replay(s, op('a'), body(t, {}, timed))).toThrow('MISSING_SLICE');
  expect(() => replay({ ...base, tag: group(...Object.values(base.tag.entities).filter((r) => r.id !== 'TODAY')) },
    op('a'), body(t, {}, timed))).toThrow('REFERENCE');
  s.planner = base.planner;
  s.task.entities.a.remindAt = now;
  const deadline = () => replay(s, op('a'), body(s.task.entities.a, { deadlineDay: today }, auto));
  expect(deadline).toThrow('REFERENCE');
  s.task.entities.a.dueWithTime = 0;
  expect(deadline).toThrow('RANGE');
});

test('partial, unrelated and in-place reducer writes or a private error cannot escape the full-root check', () => {
  const before = structuredClone(base);
  const original = pinned.reduce;
  const spy = vi.spyOn(pinned, 'reduce');
  const payload = body(base.task.entities.a, { title: 'Call', tagIds: [] });
  const attempt = () => replay(base, op('a'), payload);
  spy.mockImplementationOnce((s) => s);
  expect(attempt).toThrow('REDUCER');
  spy.mockImplementationOnce((s, action) => ({ ...original(s, action), tag: s.tag }));
  expect(attempt).toThrow('REDUCER');
  spy.mockImplementationOnce((s, action) => {
    s.extra.untouched = false;
    return original(s, action);
  });
  expect(attempt).toThrow('REDUCER');
  spy.mockImplementationOnce(() => { throw Error('private data'); });
  expect(attempt).toThrow(/^REDUCER$/);
  expect(base).toStrictEqual(before);
});
