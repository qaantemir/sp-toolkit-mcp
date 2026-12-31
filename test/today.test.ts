import { afterEach, expect, test, vi } from 'vitest';
import { snapshot, validate, type State } from '../src/state';
import { applyToday, isToday, reorderToday, todayTypes } from '../src/today';
import * as pinned from '../vendor/reducers.js';
import { SUPER_SYNC_MAX_ENTITY_IDS_PER_OP as maxIds } from '../vendor/supersync-http-constants';
import { fixture, group } from './examples';

const plan = '[Task Shared] planDeadlineTasksForToday';
const legacy = '[Task Shared] moveTaskInTodayTagList';
const move = '[WorkContextMeta] Move Task in Today';
const yesterday = '2026-02-28';
const today = '2026-03-01';
const tomorrow = '2026-03-02';
const boundary = new Date(2026, 2, 2, 4, 30).getTime();
const offset = 270 * 60_000;
const order = ['t', 'old', 'b', 'last'];
const body = (actionPayload: object) => ({ actionPayload, entityChanges: [] });
const deadlines = (...taskIds: string[]) => body({ taskIds, today, startOfNextDayDiffMs: offset });
const meta = (actionType: string, ...entityIds: string[]) => ({
  actionType, entityId: entityIds[0], entityIds,
  entityType: actionType === move ? 'TAG' : 'TASK', opType: actionType === plan ? 'UPD' : 'MOV',
});
const drag = {
  taskId: 't', afterTaskId: 'b', workContextId: 'TODAY', workContextType: 'TAG',
  src: 'UNDONE', target: 'UNDONE',
};

function initial() {
  const s = snapshot.parse(fixture());
  const tasks = s.task.entities;
  tasks.t.dueDay = tasks.b.dueDay = today;
  function add(id: string, fields: Partial<typeof tasks.t>) {
    s.task.ids.push(id);
    tasks[id] = {
      id, title: id, projectId: 'INBOX_PROJECT', tagIds: [], subTaskIds: [],
      isDone: false, modified: 47, deadlineDay: today, ...fields,
    };
    if (!fields.parentId) s.project.entities.INBOX_PROJECT.taskIds!.push(id);
  }
  add('old', { dueDay: yesterday });
  add('last', { dueDay: today });
  add('free', { dueDay: null });
  add('parent', { dueDay: yesterday, subTaskIds: ['child'] });
  add('child', { parentId: 'parent' });
  add('over', {
    dueWithTime: new Date(2026, 2, 1, 4, 29).getTime(), remindAt: 123,
    deadlineDay: null, deadlineWithTime: boundary - 1, deadlineRemindAt: boundary - 60_000,
  });
  add('timed', { dueWithTime: boundary - 1, remindAt: boundary - 2 });
  add('future', { dueDay: tomorrow });
  add('later', { dueWithTime: boundary, remindAt: boundary });
  add('other', { deadlineDay: null, deadlineWithTime: boundary });
  add('done', { isDone: true, doneOn: 123, dueDay: yesterday });
  s.tag.ids.push('TODAY');
  s.tag.entities.TODAY = { id: 'TODAY', title: 'Today', taskIds: [...order] };
  const days = {
    [yesterday]: ['parent', 'done', 'old'], [today]: ['t', 'timed'], [tomorrow]: ['future', 'parent'],
  };
  return Object.assign(s, { planner: { days, addPlannedTasksDialogLastShown: yesterday } });
}
afterEach(() => vi.restoreAllMocks());

test('deadline rollover uses the payload clock, plans parents first and clears only overdue schedules', () => {
  expect(todayTypes).toContain(plan);
  const s = initial();
  const keys = ['child', 'over', 'parent', 'future', 'later', 'timed', 'old', 'free', 'done', 'other', 't'];
  const op = { ...meta(plan, ...keys), timestamp: new Date(2030, 0, 1).getTime() };
  const expected = initial();
  for (const k of ['parent', 'over', 'old', 'free']) expected.task.entities[k].dueDay = today;
  Object.assign(expected.task.entities.over, { dueWithTime: undefined, remindAt: undefined });
  expected.planner.days[yesterday] = ['done'];
  expected.planner.days[tomorrow] = ['future'];
  expected.tag.entities.TODAY.taskIds = ['free', 'timed', 'parent', 'over', ...order];
  const next = applyToday(s, op, deadlines(...keys));
  validate(next);
  expect(next).toStrictEqual(expected);
  expect(applyToday(next, op, deadlines(...keys))).toStrictEqual(expected);
  expect(s).toStrictEqual(initial());
});

test('single-ID replay respects a parent in raw order or due by time, otherwise plans the child', () => {
  const op = { ...meta(plan, 'child'), entityIds: undefined };
  const s = initial();
  const run = () => applyToday(s, op, deadlines('child'));
  s.tag.entities.TODAY.taskIds!.push('parent');
  expect(run()).toStrictEqual(s);
  s.tag.entities.TODAY.taskIds!.pop();
  Object.assign(s.task.entities.parent, { dueDay: null, dueWithTime: boundary - 1 });
  expect(run()).toStrictEqual(s);
  s.task.entities.parent.dueWithTime = boundary;
  const expected = structuredClone(s);
  expected.task.entities.child.dueDay = today;
  expected.tag.entities.TODAY.taskIds!.unshift('child');
  expect(run()).toStrictEqual(expected);
});

test('order-only repair retains the exact schedule, reminder and Planner slot', () => {
  const s = initial();
  s.tag.entities.TODAY.taskIds = [];
  s.task.entities.t.deadlineDay = today;
  const expected = structuredClone(s);
  expected.tag.entities.TODAY.taskIds = ['timed', 't'];
  const run = applyToday(s, meta(plan, 't', 'timed'), deadlines('t', 'timed'));
  expect(run).toStrictEqual(expected);
});

test.each([
  ['t', 'last', ['old', 'b', 't', 'last']],
  ['last', 't', ['last', 't', 'old', 'b']],
  ['b', 'last', order],
] as const)('legacy MOV places %s before %s in stored order, preserving all other slices', (fromTaskId, toTaskId, ids) => {
  expect(todayTypes).toContain(legacy);
  const s = initial();
  s.section = group({ id: 's', title: 'S', contextId: 'TODAY', contextType: 'TAG', taskIds: ['last', 't'] });
  const expected = structuredClone(s);
  expected.tag.entities.TODAY.taskIds = [...ids];
  const op = meta(legacy, toTaskId, fromTaskId);
  const payload = body({ fromTaskId, toTaskId });
  const next = applyToday(s, op, payload);
  validate(next);
  expect(next).toStrictEqual(expected);
  expect(applyToday(next, op, payload)).toStrictEqual(expected);
  expect(s.tag.entities.TODAY.taskIds).toStrictEqual(order);
});

test('new Today drags use the TAG creator, after-anchor or null, replaying independently of current time', () => {
  const s = initial();
  s.globalConfig = { misc: { startOfNextDayTime: '04:30' } };
  const now = vi.spyOn(Date, 'now').mockReturnValue(boundary - 1);
  const change = reorderToday(s, 't', 'b');
  expect(change).toStrictEqual({
    actionType: move, opType: 'MOV', entityType: 'TAG', entityId: 'TODAY', payload: body(drag),
  });
  expect(isToday(change)).toBe(true);
  expect(isToday({ ...change, entityType: 'PROJECT' })).toBe(false);
  expect(isToday(meta(move, 'g'))).toBe(false);
  const expected = structuredClone(s);
  expected.tag.entities.TODAY.taskIds = ['old', 'b', 't', 'last'];
  const next = applyToday(s, change, change.payload);
  expect(next).toStrictEqual(expected);
  const first = reorderToday(next, 't', null);
  now.mockReturnValue(boundary);
  expect(applyToday(next, meta(move, 'TODAY'), first.payload)).toStrictEqual(s);
  expect(() => reorderToday(s, 't', 'b')).toThrow('CONFLICT');
});

test('preparation rejects protected, hidden, stale or unchanged rows and malformed IDs', () => {
  vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 2, 1, 12).getTime());
  const s = initial();
  const send = () => reorderToday(s, 't', 'b');
  expect(() => reorderToday(s, 't', null)).toThrow('CONFLICT');
  expect(() => reorderToday(s, 't', 'old')).toThrow('CONFLICT');
  expect(() => reorderToday(s, 't', 't')).toThrow('REFERENCE');
  expect(() => reorderToday(s, 'free', 'b')).toThrow('REFERENCE');
  expect(() => reorderToday(s, 't', 'missing')).toThrow('REFERENCE');
  expect(() => reorderToday(s, '__proto__', null)).toThrow('INVALID_PARAMS');
  for (const k of ['t', 'b']) {
    const task = s.task.entities[k];
    task.title = ' SP-TEST-marker';
    expect(send).toThrow('FORBIDDEN');
    task.title = k;
    task.isDone = true;
    expect(send).toThrow('UNSUPPORTED');
    task.isDone = false;
  }
  s.project.entities.INBOX_PROJECT.isArchived = true;
  expect(send).toThrow('UNSUPPORTED');
  s.project.entities.INBOX_PROJECT.isArchived = false;
  delete s.project.entities.INBOX_PROJECT.backlogTaskIds;
  expect(send).toThrow('REFERENCE');
  s.project.entities.INBOX_PROJECT.backlogTaskIds = ['b'];
  s.section = group({ id: 's', title: 'S', contextId: 'TODAY', contextType: 'TAG', taskIds: ['b'] });
  expect(send).toThrow('UNSUPPORTED');
});

test('envelopes bind the exact type, primary ID and ordered footprint, including [to, from]', () => {
  const s = initial();
  for (const [op, payload] of [
    [meta(plan, 'free', 'old'), deadlines('free', 'old')],
    [meta(legacy, 'b', 't'), body({ toTaskId: 'b', fromTaskId: 't' })],
    [meta(move, 'TODAY'), body(drag)],
  ] as const) {
    for (const patch of [{ actionType: 'unknown' }, { entityType: 'PROJECT' }, { opType: 'BATCH' }])
      expect(() => applyToday(s, { ...op, ...patch }, payload)).toThrow('UNSUPPORTED');
    for (const entityIds of [[], ['other'], [...op.entityIds, 'other']])
      expect(() => applyToday(s, { ...op, entityIds }, payload)).toThrow('REFERENCE');
    if (op.actionType !== move) {
      for (const patch of [
        { entityId: op.entityIds[1] }, { entityId: undefined }, { entityIds: undefined },
        { entityIds: op.entityIds.toReversed() }, { entityIds: [op.entityId] },
      ]) expect(() => applyToday(s, { ...op, ...patch }, payload)).toThrow('REFERENCE');
    }
    for (const invalid of [
      { ...payload, entityChanges: [{}] }, { ...payload, meta: {} }, payload.actionPayload,
      body({ ...payload.actionPayload, type: 'other' }), body({ ...payload.actionPayload, meta: {} }),
    ]) expect(() => applyToday(s, op, invalid)).toThrow('DELTA');
  }
});

test('rejects invalid days, offsets, identifiers, oversized batches and non-ordering actions', () => {
  const s = initial();
  const a = { taskIds: ['free'], today, startOfNextDayDiffMs: 0 };
  for (const patch of [
    { today: '2026-02-29' }, { today: undefined }, { taskIds: [] }, { taskIds: Array(maxIds + 1).fill('free') },
    ...[undefined, -60_000, 1, 1.5, 86_400_000, Infinity].map((startOfNextDayDiffMs) => ({ startOfNextDayDiffMs })),
    ...['', ' ', 'null', 'undefined', 'free ', 'constructor', '__proto__', 'x'.repeat(256)].map((k) => ({ taskIds: [k] })),
  ]) expect(() => applyToday(s, meta(plan, 'free'), body({ ...a, ...patch }))).toThrow('DELTA');
  for (const patch of [
    { src: 'BACKLOG' }, { target: 'DONE' }, { workContextId: 'g' }, { workContextType: 'PROJECT' },
    { afterTaskId: undefined }, { taskId: 'prototype' },
  ]) expect(() => applyToday(s, meta(move, 'TODAY'), body({ ...drag, ...patch }))).toThrow('DELTA');
  expect(() => applyToday(s, meta(legacy, 'b', 't'), body(drag))).toThrow('DELTA');
  expect(() => applyToday(s, meta(legacy, 'b', 't'), body({ toTaskId: 'b', fromTaskId: 'null' }))).toThrow('DELTA');
});

test('invalid links, incomplete slices and missing anchors fail before reducing any row', () => {
  const s = initial();
  const spy = vi.spyOn(pinned, 'reduce');
  for (const k of ['free', 'missing', 'a'])
    expect(() => applyToday(s, meta(plan, 'free', k), deadlines('free', k))).toThrow('REFERENCE');
  for (const [toTaskId, fromTaskId] of [['b', 'b'], ['free', 't'], ['b', 'free'], ['missing', 't']])
    expect(() => applyToday(s, meta(legacy, toTaskId, fromTaskId), body({ toTaskId, fromTaskId }))).toThrow('REFERENCE');
  const run = (input: State) => applyToday(input, meta(plan, 'parent'), deadlines('parent'));
  for (const planner of [undefined, {}, { days: { bogus: [] } }, { days: { [today]: null } }])
    expect(() => run({ ...s, planner })).toThrow('MISSING_SLICE');
  for (const taskIds of [undefined, ['t', 't'], ['missing'], ['a']]) {
    s.tag.entities.TODAY.taskIds = taskIds;
    expect(() => run(s)).toThrow('REFERENCE');
  }
  s.tag.entities.TODAY.taskIds = [];
  s.task.entities.parent.remindAt = 123;
  expect(() => run(s)).toThrow('REFERENCE');
  delete s.task.entities.parent.remindAt;
  s.task.entities.parent.dueDay = null;
  s.task.entities.parent.dueWithTime = Number.MAX_SAFE_INTEGER;
  expect(() => run(s)).toThrow('RANGE');
  s.task.entities.parent.subTaskIds = [];
  expect(() => run(s)).toThrow('HIERARCHY');
  expect(spy).not.toHaveBeenCalled();
});

test('full-result check rejects partial planning, unrelated writes and exceptions without leaking content', () => {
  const s = initial();
  const run = () => applyToday(s, meta(plan, 'parent'), deadlines('parent'));
  const original = pinned.reduce;
  const spy = vi.spyOn(pinned, 'reduce');
  for (const patch of [{ planner: s.planner }, { tasks: s.task }, { tag: s.tag }, { unrelated: true }]) {
    spy.mockImplementationOnce((state, action) => ({ ...original(state, action), ...patch }));
    expect(run).toThrow(/^REDUCER$/);
  }
  spy.mockImplementationOnce((state, action) => ({ ...original(state, action), projects: group() }));
  expect(() => applyToday(s, meta(legacy, 't', 'b'), body({ toTaskId: 't', fromTaskId: 'b' }))).toThrow('REDUCER');
  spy.mockImplementationOnce(() => { throw Error('private data'); });
  expect(run).toThrow(/^REDUCER$/);
  expect(s).toStrictEqual(initial());
});
