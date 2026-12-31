import { expect, test, vi } from 'vitest';
import { snapshot, validate, type State } from '../src/state';
import { applyTaskBulk as replay, taskBulkTypes } from '../src/task-bulk';
import * as pinned from '../vendor/reducers.js';
import { SUPER_SYNC_MAX_ENTITY_IDS_PER_OP as maxIds } from '../vendor/supersync-http-constants';
import { group } from './examples';

const shared = '[Task Shared] updateTasks';
const simple = '[Task] Update multiple Tasks (simple)';
const add = '[Task Shared] addTagToTask';
const remove = '[Task Shared] removeTagsForAllTasks';
const day = '2026-03-01';
const stamp = Date.UTC(2026, 2, 1, 12);
const task = (id: string, tagIds: string[] = []) => ({
  id, title: id, projectId: 'p', tagIds, subTaskIds: [] as string[], isDone: false,
  modified: 8, timeEstimate: 30, timeSpent: 12, timeSpentOnDay: { [day]: 12 },
});
const archive = (...ids: string[]) => ({
  task: group(...ids.map((k) => ({
    ...task(k, ['g']), isDone: true, doneOn: 7, repeatCfgId: 'r', subTasks: [],
  }))),
  lastTimeTrackingFlush: 11,
  timeTracking: { project: { p: { [day]: { s: 7, e: 19 } } }, tag: {} },
});
const base = snapshot.parse({
  task: group<State['task']['entities'][string]>(
    { ...task('a', ['g', 'h']), subTaskIds: ['child'], dueDay: day },
    { ...task('child', ['h', 'k']), parentId: 'a', dueDay: day },
    task('b'), task('c', ['g', 'h']),
  ),
  project: group({ id: 'p', title: 'P', taskIds: ['b', 'a'], backlogTaskIds: ['c'] }),
  tag: group(
    { id: 'TODAY', title: 'Today', taskIds: ['a'] },
    { id: 'g', title: 'G', taskIds: ['c', 'a'] },
    { id: 'h', title: 'H', taskIds: ['a', 'c', 'child'] },
    { id: 'k', title: 'K', taskIds: ['child'] },
    { id: 'free', title: 'Free', taskIds: [] },
  ),
  section: group({ id: 's', title: 'S', contextType: 'PROJECT', contextId: 'p', taskIds: ['b', 'a'] }),
  planner: { days: {} },
  taskRepeatCfg: group({ id: 'r', title: 'Repeat', tagIds: ['g'] }),
  archiveYoung: archive('y1', 'y2'),
  archiveOld: archive('old', 'other'),
  extra: { preserved: ['b'] },
});
const meta = (actionType: string, ...entityIds: string[]) => ({
  actionType, entityId: entityIds[0], entityIds, opType: 'UPD',
  entityType: actionType === remove ? 'TAG' : 'TASK', timestamp: stamp,
});
const body = (actionPayload: object) => ({ actionPayload, entityChanges: [] });
const one = (id: string, changes: object) => ({ id, changes });
const addTo = (taskId: string, tagId: string) => body({ taskId, tagId });
const strip = (...tagIdsToRemove: string[]) => body({ tagIdsToRemove });

test.each([shared, simple])('%s: exact active patches, not a series of single updates', (type) => {
  const before = structuredClone(base);
  const rows = [
    one('c', { title: 'new', priority: 3, isDone: true, doneOn: 99 }),
    one('b', { notes: '', timeEstimate: 0, priority: null, modified: 123 }),
    one('child', { title: 'edited child', tagIds: ['k', 'h'] }),
  ];
  const payload = type === shared ? body({ tasks: rows }) :
    body({ taskUpdates: rows, isIgnoreShortSyntax: true });
  const op = meta(type, 'c', 'b', 'child');
  const expected = structuredClone(base);
  Object.assign(expected.task.entities.c, { title: 'new', priority: 3, isDone: true, doneOn: 99 });
  Object.assign(expected.task.entities.b, { notes: '', timeEstimate: 0, priority: null, modified: 123 });
  Object.assign(expected.task.entities.child, { title: 'edited child', tagIds: ['k', 'h'] });
  const next = replay(base, op, payload);
  validate(next);
  expect(next).toStrictEqual(expected);
  expect(replay(next, op, payload)).toStrictEqual(expected);
  expect(base).toStrictEqual(before);
});

test('one target may lose entityIds in transport; no implicit completion or modified stamps', () => {
  const op = { ...meta(simple, 'b'), entityIds: undefined };
  const next = replay(base, op, body({ taskUpdates: [one('b', { isDone: true, doneOn: 45 })] }));
  const expected = structuredClone(base);
  Object.assign(expected.task.entities.b, { isDone: true, doneOn: 45 });
  expect(next).toStrictEqual(expected);
  expect(() => replay(next, op, body({ taskUpdates: [one('b', { isDone: false })] }))).toThrow('DELTA');
});

test('logical-day migration leaves TODAY order, parent aggregates, planner and history alone', () => {
  const op = meta(shared, 'child', 'a');
  const dueDay = '2026-02-28';
  const payload = body({ tasks: [one('child', { dueDay }), one('a', { dueDay })] });
  const expected = structuredClone(base);
  expected.task.entities.child.dueDay = expected.task.entities.a.dueDay = dueDay;
  expect(replay(base, op, payload)).toStrictEqual(expected);
  const s = structuredClone(base);
  s.planner = { days: { [day]: ['a'] } };
  expect(() => replay(s, op, payload)).toThrow('REFERENCE');
  delete s.planner;
  expect(() => replay(s, op, payload)).toThrow('MISSING_SLICE');
  s.planner = { days: {} };
  delete s.task.entities.a.dueDay;
  s.task.entities.a.dueWithTime = 0;
  expect(() => replay(s, op, payload)).toThrow('REFERENCE');
  delete s.task.entities.a.dueWithTime;
  s.task.entities.a.remindAt = 42;
  expect(() => replay(s, op, payload)).toThrow('REFERENCE');
});

test('shared: remote archive handler updates both stores in sequence, separately from active updateMany', () => {
  const before = structuredClone(base);
  const op = meta(shared, 'y2', 'old', 'b', 'y1');
  const payload = body({ tasks: [
    one('y2', { title: 'Y', tagIds: ['h', 'g'] }), one('old', { priority: null, tagIds: [] }),
    one('b', { notes: 'active' }), one('y1', { timeEstimate: 90, notes: 'history' }),
  ] });
  const expected = structuredClone(base);
  const modified = stamp + 100;
  Object.assign(expected.archiveYoung!.task.entities.y2, { title: 'Y', tagIds: ['h', 'g'], modified });
  Object.assign(expected.archiveYoung!.task.entities.y1, { timeEstimate: 90, notes: 'history', modified });
  Object.assign(expected.archiveOld!.task.entities.old, { priority: null, tagIds: [], modified });
  expected.task.entities.b.notes = 'active';
  vi.useFakeTimers({ now: modified });
  try {
    const next = replay(base, op, payload);
    validate(next);
    expect(next).toStrictEqual(expected);
    expect(base).toStrictEqual(before);
  } finally {
    vi.useRealTimers();
  }
});

test('legacy add/remove preserve stored order: a complete journal can restore reciprocity before commit', () => {
  const before = structuredClone(base);
  const op = meta(add, 'child', 'free');
  const payload = addTo('child', 'free');
  const expected = structuredClone(base);
  expected.task.entities.child.tagIds.push('free');
  const next = replay(base, op, payload);
  expect(next).toStrictEqual(expected);
  expect(replay(next, op, payload)).toStrictEqual(expected);
  expect(() => validate(next)).toThrow('REFERENCE');
  const end = replay(next, { ...meta(remove, 'free'), entityIds: undefined }, strip('free'));
  validate(end);
  expect(end).toStrictEqual(before);
  expect(base).toStrictEqual(before);
  expect(replay(base, meta(add, 'a', 'g'), addTo('a', 'g'))).toStrictEqual(base);
  expect(replay(base, meta(remove, 'free'), strip('free'))).toStrictEqual(base);
});

test('legacy removal filters every active task, including children and backlog, never deleting tags or archived references', () => {
  const op = meta(remove, 'g', 'h');
  const expected = structuredClone(base);
  expected.task.entities.a.tagIds = [];
  expected.task.entities.c.tagIds = [];
  expected.task.entities.child.tagIds = ['k'];
  const next = replay(base, op, strip('g', 'h'));
  expect(next).toStrictEqual(expected);
  expect(() => validate(next)).toThrow('REFERENCE');
  expect(replay(next, op, strip('g', 'h'))).toStrictEqual(expected);
});

test('a later legacy action can close a one-sided change without fabricating a new list order', () => {
  const removed = replay(base, meta(remove, 'g'), strip('g'));
  const first = replay(removed, meta(add, 'a', 'g'), addTo('a', 'g'));
  const end = replay(first, meta(add, 'c', 'g'), addTo('c', 'g'));
  const expected = structuredClone(base);
  expected.task.entities.a.tagIds = ['h', 'g'];
  expected.task.entities.c.tagIds = ['h', 'g'];
  validate(end);
  expect(end).toStrictEqual(expected);
});

test('the four creators cannot exchange payloads, forge metadata or hide additional changes', () => {
  const rows = [one('b', { title: 'B' }), one('c', { notes: 'C' })];
  const cases = [
    [meta(shared, 'b', 'c'), body({ tasks: rows })],
    [meta(simple, 'b', 'c'), body({ taskUpdates: rows })],
    [meta(add, 'b', 'g'), addTo('b', 'g')],
    [meta(remove, 'g', 'h'), strip('g', 'h')],
  ] as const;
  expect(taskBulkTypes).toEqual(cases.map(([op]) => op.actionType));
  for (const [op, payload] of cases) {
    for (const patch of [
      { actionType: '[Task] Update Tasks' }, { actionType: 'constructor' },
      { opType: 'BATCH' }, { entityType: op.entityType === 'TAG' ? 'TASK' : 'TAG' },
    ]) expect(() => replay(base, { ...op, ...patch }, payload)).toThrow('UNSUPPORTED');
    for (const patch of [
      { entityId: undefined }, { entityId: op.entityIds[1] }, { entityIds: undefined },
      { entityIds: [] }, { entityIds: [op.entityId] }, { entityIds: op.entityIds.toReversed() },
      { entityIds: [...op.entityIds, 'extra'] }, { entityIds: [op.entityId, op.entityId] },
    ]) expect(() => replay(base, { ...op, ...patch }, payload)).toThrow('REFERENCE');
    for (const invalid of [
      null, payload.actionPayload, { ...payload, unknown: true }, { ...payload, entityChanges: [{}] },
      body({ ...payload.actionPayload, type: shared }), body({ ...payload.actionPayload, meta: {} }),
      body({ ...payload.actionPayload, clearedFields: ['projectId'] }),
      ...cases.filter(([other]) => other !== op).map(([, p]) => p),
    ]) expect(() => replay(base, op, invalid)).toThrow('DELTA');
  }
});

test('rejects empty or ambiguous batches, unsafe IDs, extra fields and non-wire values', () => {
  const op = meta(shared, 'b');
  const row = one('b', { title: 'B' });
  for (const invalid of [
    { tasks: [] }, { tasks: Array(maxIds + 1).fill(row) }, { tasks: [row], isIgnoreShortSyntax: true },
    { tasks: [{ ...row, subTasks: [] }] }, { tasks: [task('b')] },
  ]) expect(() => replay(base, op, body(invalid))).toThrow('DELTA');
  for (const c of [
    {}, { title: ' ' }, { title: 'B', notes: undefined }, { tagIds: ['g', 'g'] },
    { projectId: 'p' }, { subTaskIds: [] }, { parentId: 'a' }, { timeSpent: 12 }, { id: 'c' },
    { dueDay: '2026-02-30' }, { priority: 4 }, { timeEstimate: -1 }, { modified: Infinity },
    { isDone: true }, { doneOn: 1 }, { isDone: false, doneOn: 3 }, { isDone: true, doneOn: null },
  ]) expect(() => replay(base, op, body({ tasks: [one('b', c)] }))).toThrow('DELTA');
  for (const k of ['', ' ', 'b ', 'null', 'undefined', '__proto__', 'prototype', 'toString', 'a'.repeat(256)]) {
    expect(() => replay(base, meta(shared, k), body({ tasks: [one(k, row.changes)] }))).toThrow('DELTA');
    expect(() => replay(base, meta(add, 'b', k), addTo('b', k))).toThrow('DELTA');
    expect(() => replay(base, meta(remove, k), strip(k))).toThrow('DELTA');
  }
  expect(() => replay(base, meta(shared, 'b', 'b'), body({ tasks: [row, row] }))).toThrow('REFERENCE');
  expect(() => replay(base, meta(simple, 'b'), body({ taskUpdates: [row], isIgnoreShortSyntax: 1 }))).toThrow('DELTA');
  expect(() => replay(base, meta(remove, 'g'), strip())).toThrow('DELTA');
  expect(() => replay(base, meta(remove, 'g', 'g'), strip('g', 'g'))).toThrow('DELTA');
});

test('rejects partial, stale or unsafe active and archive edits before the first reducer', () => {
  const row = one('b', { title: 'first' });
  const run = (k: string, changes: object) =>
    replay(base, meta(shared, 'b', k), body({ tasks: [row, one(k, changes)] }));
  const spy = vi.spyOn(pinned, 'reduce');
  try {
    expect(() => run('missing', { notes: 'x' })).toThrow('REFERENCE');
    expect(() => run('c', { tagIds: [] })).toThrow('UNSUPPORTED');
    for (const k of ['child', 'a']) expect(() => run(k, { timeEstimate: 1 })).toThrow('HIERARCHY');
    for (const changes of [{ modified: 10 }, { isDone: true, doneOn: 9 }, { dueDay: day }])
      expect(() => run('old', changes)).toThrow('UNSUPPORTED');
    expect(() => run('old', { tagIds: ['missing'] })).toThrow('REFERENCE');
    const first = one('old', { title: 'archived' });
    expect(() => replay(base, meta(simple, 'old'), body({ taskUpdates: [first] }))).toThrow('REFERENCE');
    const incomplete = structuredClone(base);
    delete incomplete.archiveYoung;
    expect(() => replay(incomplete, meta(shared, 'old'), body({ tasks: [first] }))).toThrow('REFERENCE');
    incomplete.archiveYoung = archive('old');
    expect(() => replay(incomplete, meta(shared, 'old'), body({ tasks: [first] }))).toThrow('ARCHIVE');
    expect(spy).not.toHaveBeenCalled();
  } finally {
    spy.mockRestore();
  }
});

test('tag actions require real tasks, ordinary tags, complete order lists and unambiguous IDs', () => {
  for (const k of ['missing', 'old'])
    expect(() => replay(base, meta(add, k, 'g'), addTo(k, 'g'))).toThrow('REFERENCE');
  for (const k of ['TODAY', 'KANBAN_IN_PROGRESS', 'EM_IMPORTANT', 'EM_URGENT', 'missing']) {
    const error = k === 'missing' ? 'REFERENCE' : 'UNSUPPORTED';
    expect(() => replay(base, meta(add, 'b', k), addTo('b', k))).toThrow(error);
    expect(() => replay(base, meta(remove, 'g', k), strip('g', k))).toThrow(error);
  }
  const s = structuredClone(base);
  for (const taskIds of [undefined, ['a', 'a'], ['missing']]) {
    s.tag.entities.g.taskIds = taskIds;
    expect(() => replay(s, meta(remove, 'g'), strip('g'))).toThrow('REFERENCE');
  }
  s.tag.entities.g.taskIds = ['c', 'a'];
  s.task.entities.a.tagIds.push('h');
  expect(() => replay(s, meta(add, 'a', 'k'), addTo('a', 'k'))).toThrow('REFERENCE');
  s.task.entities.a.tagIds.pop();
  s.archiveOld = archive('a');
  expect(() => replay(s, meta(remove, 'g'), strip('g'))).toThrow('ARCHIVE');
});

test('rejects dropped rows, unrelated writes, bad archive stamps and reducer exceptions', () => {
  const op = meta(shared, 'b');
  const payload = body({ tasks: [one('b', { title: 'new' })] });
  const original = pinned.reduce;
  const spy = vi.spyOn(pinned, 'reduce');
  try {
    spy.mockImplementationOnce((s) => s);
    expect(() => replay(base, op, payload)).toThrow('REDUCER');
    spy.mockImplementationOnce((s, a) => ({ ...original(s, a), extra: {} }));
    expect(() => replay(base, meta(remove, 'g'), strip('g'))).toThrow('REDUCER');
    spy.mockImplementationOnce((s, a) => ({ ...original(s, a), tag: group() }));
    expect(() => replay(base, meta(add, 'b', 'g'), addTo('b', 'g'))).toThrow('REDUCER');
    spy.mockImplementationOnce(original).mockImplementationOnce((s, a) => {
      const result = original(s, a);
      result.tasks.entities.old.modified = -1;
      return result;
    });
    expect(() => replay(base, meta(shared, 'old'), body({ tasks: [one('old', { notes: 'x' })] }))).toThrow('REDUCER');
    spy.mockImplementationOnce(() => { throw Error('private data'); });
    expect(() => replay(base, op, payload)).toThrow(/^REDUCER$/);
  } finally {
    spy.mockRestore();
  }
});
