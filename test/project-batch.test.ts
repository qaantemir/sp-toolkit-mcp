import { expect, test, vi } from 'vitest';
import { applyProjectBatch as replay, projectBatchTypes } from '../src/project-batch';
import { apply, snapshot, validate, type State } from '../src/state';
import * as pinned from '../vendor/reducers.js';
import { group } from './examples';

const op = {
  actionType: '[Task Shared] batchUpdateForProject', opType: 'BATCH', entityType: 'PROJECT',
  entityId: 'p', entityIds: ['p'], timestamp: 200,
};
const task = (id: string, projectId = 'p') => ({
  id, title: id, projectId, subTaskIds: [] as string[], tagIds: [] as string[],
  timeSpent: 12, timeSpentOnDay: { '2026-03-01': 12 }, timeEstimate: 30, modified: 8,
});
const base = snapshot.parse({
  task: {
    ...group<State['task']['entities'][string]>(
      { ...task('a'), subTaskIds: ['child'], tagIds: ['g'] },
      task('other', 'q'), { ...task('child'), parentId: 'a', tagIds: ['g'] },
      { ...task('b'), dueDay: '2026-03-01', notes: 'old' }, task('c'),
    ),
    ids: ['c', 'child', 'a', 'other', 'b'], selectedTaskId: 'child',
  },
  project: group(
    { id: 'p', title: 'P', taskIds: ['b', 'c', 'a'], backlogTaskIds: [], extra: true },
    { id: 'q', title: 'Q', taskIds: [], backlogTaskIds: ['other'], extra: false },
  ),
  tag: group(
    { id: 'g', title: 'Tag', taskIds: ['child', 'a'] },
    { id: 'TODAY', title: 'Today', taskIds: ['b'] },
  ),
  planner: { days: { '2026-03-01': ['b'] } },
  section: group({ id: 's', title: 'S', contextType: 'PROJECT', contextId: 'p', taskIds: ['c', 'b'] }),
  archiveYoung: { task: group(task('young')) },
  archiveOld: { task: group(task('old')) },
  extra: { preserved: ['a'] },
});
const body = (operations: object[], createdTaskIds: object = {}, createdTaskTimestamp?: number) => ({
  actionPayload: {
    projectId: 'p', operations, createdTaskIds,
    ...(createdTaskTimestamp === undefined ? {} : { createdTaskTimestamp }),
  },
  entityChanges: [],
});
const update = (taskId: string, updates: object) => ({ type: 'update', taskId, updates });
const create = (tempId: string, data: object = {}) => ({ type: 'create', tempId, data: { title: 'New', ...data } });
const reorder = (...taskIds: string[]) => ({ type: 'reorder', taskIds });
const edit = update('b', { notes: '', timeEstimate: 0 });
const add = create('temp-new');
const ids = { 'temp-new': 'new' };

test('update uses entity enumeration, not task.ids or previous project order; replay is stable', () => {
  expect(projectBatchTypes).toEqual([op.actionType]);
  const original = structuredClone(base);
  const wire = body([edit, update('child', { title: 'child #literal' })]);
  const expected = structuredClone(base);
  Object.assign(expected.task.entities.b, { notes: '', timeEstimate: 0 });
  expected.task.entities.child.title = 'child #literal';
  expected.project.entities.p.taskIds = ['a', 'b', 'c'];
  const next = replay(base, { ...op, entityIds: undefined }, wire);
  expect(next).toStrictEqual(expected);
  expect(replay(next, op, wire)).toStrictEqual(expected);
  expect(base).toStrictEqual(original);
});

test('one project action creates a family, patches a task and orders all roots, preserving every other slice', () => {
  const wire = body([
    create('temp-1', { parentId: null, isDone: false }),
    create('temp_2', { notes: 'detail', timeEstimate: 99 }),
    update('a', { title: 'edited' }),
    create('temp-3', { parentId: 'temp-1' }), create('temp_4', { parentId: 'temp-1' }),
    reorder('temp_2', 'c', 'temp-1', 'a', 'b'),
  ], { 'temp-1': 'parent', temp_2: 'single', 'temp-3': 'one', temp_4: 'two' }, 100);
  const original = structuredClone({ base, wire });
  const expected = structuredClone(base);
  expected.project.entities.p.taskIds = ['single', 'c', 'parent', 'a', 'b'];
  expected.task.entities.a.title = 'edited';
  const created = (id: string, parentId?: string) => ({
    id, parentId, projectId: 'p', title: 'New', notes: '', created: 100, isDone: false,
    subTaskIds: [], attachments: [], tagIds: [], timeSpent: 0, timeSpentOnDay: {}, timeEstimate: 0,
  });
  expected.task.ids.push('parent', 'single', 'one', 'two');
  Object.assign(expected.task.entities, {
    parent: { ...created('parent'), subTaskIds: ['one', 'two'] },
    single: { ...created('single'), notes: 'detail', timeEstimate: 99 },
    one: created('one', 'parent'), two: created('two', 'parent'),
  });
  const next = apply(base, op, wire);
  validate(next);
  expect(next).toStrictEqual(expected);
  expect(replay(base, op, wire)).toStrictEqual(expected);
  expect(() => apply(next, op, wire)).toThrow('REFERENCE');
  expect({ base, wire }).toStrictEqual(original);
});

test('accepts a full 50-row bridge chunk and rejects larger or empty batches', () => {
  const rows = Array.from({ length: 50 }, (_, i) => create(`temp-${i}`));
  const map = Object.fromEntries(rows.map(({ tempId }, i) => [tempId, `t${i}`]));
  const next = replay(base, op, body(rows, map, 100));
  expect(next.task.ids).toEqual([...base.task.ids, ...Object.values(map)]);
  expect(next.project.entities.p.taskIds).toEqual(['a', 'b', 'c', ...Object.values(map)]);
  expect(() => replay(base, op, body([...rows, edit], map, 100))).toThrow('DELTA');
  expect(() => replay(base, op, body([]))).toThrow('DELTA');
});

test('requires the project identity and exact persistent action envelope', () => {
  const wire = body([edit]);
  for (const patch of [{ actionType: '[Task Shared] updateTasks' }, { entityType: 'TASK' }, { opType: 'UPD' }])
    expect(() => replay(base, { ...op, ...patch }, wire)).toThrow('UNSUPPORTED');
  for (const patch of [
    { entityId: undefined }, { entityId: 'q' }, { entityIds: [] }, { entityIds: ['b'] },
    { entityIds: ['p', 'p'] }, { entityIds: ['p', 'b'] },
  ]) expect(() => replay(base, { ...op, ...patch }, wire)).toThrow('REFERENCE');
  for (const bad of [
    null, wire.actionPayload, { ...wire, entityChanges: [{}] }, { ...wire, extra: true },
    ...[{ meta: {} }, { type: 'other' }, { createdTaskIds: undefined }, { projectId: 'constructor' }]
      .map((patch) => ({ ...wire, actionPayload: { ...wire.actionPayload, ...patch } })),
  ]) expect(() => replay(base, op, bad)).toThrow('DELTA');
});

test('rejects unknown or unsafe rows and conflicting edits before a reducer can apply a prefix', () => {
  const spy = vi.spyOn(pinned, 'reduce');
  try {
    for (const row of [
      { type: 'delete', taskId: 'c' }, { type: 'future' }, { ...edit, extra: true },
      ...[{}, { title: '  ' }, { notes: undefined }, { notes: null }, { parentId: null },
        { subTaskIds: [] }, { isDone: true }, { tagIds: [] }, { timeEstimate: -1 }, { timeEstimate: 1.5 },
      ].map((patch) => update('a', patch)),
      ...['', ' x', 'toString', '__proto__', 'prototype', 'null', 'undefined', 'temp-b', 'x'.repeat(256)]
        .map((k) => update(k, { notes: 'x' })),
    ]) expect(() => replay(base, op, body([edit, row]))).toThrow('DELTA');
    for (const k of ['other', 'old', 'young', 'missing', 'b'])
      expect(() => replay(base, op, body([edit, update(k, { title: 'x' })]))).toThrow('REFERENCE');
    for (const k of ['a', 'child'])
      expect(() => replay(base, op, body([update(k, { timeEstimate: 0 })]))).toThrow('HIERARCHY');
    expect(spy).not.toHaveBeenCalled();
  } finally {
    spy.mockRestore();
  }
});

test('never falls back to local IDs or time, accepts no ambiguous or colliding mappings', () => {
  for (const wire of [
    body([add], ids), body([add], {}, 100), body([add], ids, -1), body([add], ids, 0),
    body([add], { ...ids, 'temp-other': 'extra' }, 100), body([edit], ids, 100),
    body([add], { ...ids, ['__proto__']: 'extra' }, 100),
    ...['', 'temp-other', 'constructor', 'undefined'].map((k) => body([add], { 'temp-new': k }, 100)),
    ...[{ title: ' ' }, { parentId: 'a' }, { isDone: true }, { tagIds: ['g'] }]
      .map((data) => body([create('temp-new', data)], ids, 100)),
  ]) expect(() => replay(base, op, wire)).toThrow('DELTA');
  for (const wire of [
    body([add, add], ids, 100), body([add], { 'temp-new': 'other' }, 100),
    body([add, create('temp-2')], { ...ids, 'temp-2': 'new' }, 100),
    body([add, update('new', { title: 'not yet active' })], ids, 100),
  ]) expect(() => replay(base, op, wire)).toThrow('REFERENCE');
  for (const k of ['young', 'old'])
    expect(() => replay(base, op, body([add], { 'temp-new': k }, 100))).toThrow('ARCHIVE');
  for (const slice of ['archiveYoung', 'archiveOld'])
    expect(() => replay({ ...base, [slice]: undefined }, op, body([add], ids, 100))).toThrow('MISSING_SLICE');
});

test('only zero-estimate children of new roots, after all root creates, can join the batch', () => {
  const child = create('temp-k', { parentId: 'temp-new' });
  const map = { ...ids, 'temp-k': 'k', 'temp-last': 'last' };
  for (const rows of [
    [create('temp-new', { parentId: 'temp-new' })], [create('temp-k', { parentId: 'temp-missing' })],
    [child, add], [add, child, create('temp-last')], [add, child, create('temp-last', { parentId: 'temp-k' })],
    [create('temp-new', { timeEstimate: 2 }), child],
    [add, create('temp-k', { parentId: 'temp-new', timeEstimate: 2 })],
  ]) expect(() => replay(base, op, body(rows, map, 100))).toThrow('HIERARCHY');
});

test('requires exactly one full permutation when reorder is present, including resolved roots', () => {
  const valid = reorder('c', 'b', 'a');
  const expected = structuredClone(base);
  expected.project.entities.p.taskIds = ['c', 'b', 'a'];
  expect(replay(base, op, body([valid], {}, 100))).toStrictEqual(expected);
  for (const keys of [
    ['a', 'b'], ['a', 'b', 'b'], ['a', 'b', 'child'], ['a', 'b', 'other'],
    ['a', 'b', 'temp-missing'], ['a', 'b', 'c', 'extra'],
  ]) expect(() => replay(base, op, body([reorder(...keys)]))).toThrow('REFERENCE');
  expect(() => replay(base, op, body([add, valid], ids, 100))).toThrow('REFERENCE');
  expect(() => replay(base, op, body([add, reorder('a', 'b', 'new', 'temp-new')], ids, 100))).toThrow('REFERENCE');
  expect(() => replay(base, op, body([valid, valid]))).toThrow('DELTA');
  expect(() => replay(base, op, body([reorder()]))).toThrow('DELTA');
});

test('rejects a backlog, broken indexes, foreign relationships and global cleanup of unrelated rows', () => {
  const run = (s: State) => replay(s, op, body([edit]));
  for (const patch of [{ isArchived: true }, { isDone: true }, { taskIds: undefined }, { backlogTaskIds: undefined }]) {
    const s = structuredClone(base);
    Object.assign(s.project.entities.p, patch);
    expect(() => run(s)).toThrow('REFERENCE');
  }
  const s = structuredClone(base);
  const p = s.project.entities.p;
  p.backlogTaskIds = [p.taskIds!.pop()!];
  expect(() => run(s)).toThrow('UNSUPPORTED');
  s.project = structuredClone(base.project);
  s.tag.entities.TODAY.taskIds!.push('missing');
  expect(() => run(s)).toThrow('REFERENCE');
  s.tag = structuredClone(base.tag);
  s.task.entities.child.parentId = 'other';
  expect(() => run(s)).toThrow('HIERARCHY');
  s.task = structuredClone(base.task);
  s.task.entities.child.timeSpent = 99;
  expect(() => run(s)).toThrow('RANGE');
  s.task.ids.pop();
  expect(() => run(s)).toThrow('SNAPSHOT');
});

test('fails closed on dropped edits, unexpected writes or a reducer exception, including in-place mutation', () => {
  const original = structuredClone(base);
  const reduce = pinned.reduce;
  const spy = vi.spyOn(pinned, 'reduce');
  const run = () => replay(base, op, body([edit]));
  try {
    spy.mockImplementationOnce((s) => s);
    expect(run).toThrow('REDUCER');
    for (const key of ['tasks', 'projects', 'tag', 'section', 'planner', 'archiveOld', 'extra']) {
      spy.mockImplementationOnce((s, action) => {
        const next = reduce(s, action);
        next[key].unexpected = true;
        return next;
      });
      expect(run).toThrow('REDUCER');
    }
    spy.mockImplementationOnce(() => { throw Error('private data'); });
    expect(run).toThrow(/^REDUCER$/);
    expect(base).toStrictEqual(original);
  } finally {
    spy.mockRestore();
  }
});
