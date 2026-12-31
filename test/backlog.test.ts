import { expect, test } from 'vitest';
import { applyBacklog, backlogTypes, moveAllBacklogToRegular, reorderBacklog } from '../src/backlog';
import { commands } from '../src/commands';
import { apply, snapshot, validate } from '../src/state';
import { group } from './examples';

const task = (id: string, projectId = 'p') => ({
  id, title: id, projectId, tagIds: [], isDone: id === 'done',
});
const base = snapshot.parse({
  project: group(
    { id: 'p', title: 'P', isEnableBacklog: true, taskIds: ['main'], backlogTaskIds: ['a', 'done', 'b', 'c'] },
    { id: 'q', title: 'Q', isEnableBacklog: true, taskIds: [], backlogTaskIds: ['other'] },
  ),
  task: group(task('main'), task('a'), task('done'), task('b'), task('c'), task('other', 'q')),
  tag: group(),
  section: group({ id: 's', title: 'S', contextId: 'p', contextType: 'PROJECT', taskIds: ['c'] }),
});
const open = ['a', 'b', 'c'];
const up = '[Project] Move Task Up in Backlog';
const down = '[Project] Move Task Down in Backlog';
const top = '[Project] Move Task to Top in Backlog';
const bottom = '[Project] Move Task to Bottom in Backlog';
const move = '[Project] Move Task in Backlog';
const toBacklog = '[Project] Move Task from regular to backlog';
const toRegular = '[Project] Move Task from backlog to regular';
const moveAll = '[Project] Move all backlog tasks to regular';
const all = { actionType: moveAll, entityType: 'PROJECT', opType: 'UPD', entityId: 'p' };
const whole = { actionPayload: { projectId: 'p' }, entityChanges: [] };
const meta = (actionType: string, entityId: string) => ({
  actionType, entityType: 'TASK', opType: 'MOV', entityId, entityIds: [entityId],
});
const body = (fields: object) => ({
  actionPayload: { workContextId: 'p', taskId: 'b', ...fields }, entityChanges: [],
});
const returning = (fields: object) =>
  body({ src: 'BACKLOG', target: 'UNDONE', afterTaskId: null, ...fields });

function withFamily() {
  const s = structuredClone(base);
  s.task.entities.c.subTaskIds = ['child'];
  s.task.entities.child = { ...task('child'), parentId: 'c' };
  s.task.ids.push('child');
  s.task.entities.c.tagIds = ['g'];
  s.tag = group({ id: 'g', title: 'Tag', taskIds: ['c'] });
  s.task.entities.c.dueDay = '2099-01-02';
  s.planner = { days: { '2099-01-02': ['c'] } };
  return s;
}

test.each([
  [up, 'b', open, ['b', 'a', 'done', 'c']],
  [down, 'a', open, ['done', 'b', 'a', 'c']],
  [top, 'c', open, ['c', 'a', 'done', 'b']],
  [bottom, 'a', open, ['done', 'b', 'c', 'a']],
  [up, 'c', ['a', 'c'], ['c', 'a', 'done', 'b']],
  [down, 'a', ['a', 'c'], ['done', 'b', 'c', 'a']],
  [up, 'done', open, ['done', 'a', 'b', 'c']],
  [down, 'c', open, ['a', 'done', 'b', 'c']],
] as const)('SP keyboard %s: %s with visible rows %j', (type, taskId, doneBacklogTaskIds, expected) => {
  expect(backlogTypes).toContain(type);
  const next = applyBacklog(base, meta(type, taskId), body({ taskId, doneBacklogTaskIds }));
  validate(next);
  const wanted = structuredClone(base);
  wanted.project.entities.p.backlogTaskIds = [...expected];
  expect(next).toEqual(wanted);
});

test('anchor moves round trip with TASK metadata, keep children and sections and tolerate redelivery', () => {
  const s = withFamily();
  const before = structuredClone(s);
  const change = reorderBacklog(s, 'c', 'a');
  expect(backlogTypes).toContain(change.actionType);
  expect(change).toEqual({
    actionType: move, entityType: 'TASK', entityId: 'c', opType: 'MOV',
    payload: body({ taskId: 'c', afterTaskId: 'a' }),
  });
  const next = applyBacklog(s, change, change.payload);
  expect(next.project.entities.p.backlogTaskIds).toEqual(['a', 'c', 'done', 'b']);
  expect(applyBacklog(next, meta(move, 'c'), change.payload)).toEqual(next);
  const last = reorderBacklog(next, 'c', 'b');
  expect(applyBacklog(next, last, last.payload)).toEqual(before);
  const first = reorderBacklog(next, 'done', null);
  const result = applyBacklog(next, first, first.payload);
  expect(result.project.entities.p.backlogTaskIds).toEqual(['done', 'a', 'c', 'b']);
  expect(result.task).toEqual(before.task);
  expect(result.section).toEqual(before.section);
  expect(s).toEqual(before);
  validate(result);
});

test('drag across project lists uses destination anchors and keeps the tree, section, tags and planner', () => {
  const s = withFamily();
  s.task.currentTaskId = 'main';
  const before = structuredClone(s);
  const back = body({ taskId: 'main', afterTaskId: 'done' });
  const moved = apply(s, { ...meta(toBacklog, 'main'), entityIds: undefined }, back);
  const wanted = structuredClone(s);
  wanted.project.entities.p.taskIds = [];
  wanted.project.entities.p.backlogTaskIds = ['a', 'done', 'main', 'b', 'c'];
  expect(moved).toStrictEqual(wanted);
  expect(apply(moved, meta(toBacklog, 'main'), back)).toStrictEqual(wanted);
  const first = apply(moved, meta(toRegular, 'main'), returning({ taskId: 'main' }));
  expect(first).toStrictEqual(before);
  const last = apply(first, meta(toRegular, 'c'), returning({ taskId: 'c', afterTaskId: 'main' }));
  wanted.project.entities.p.taskIds = ['main', 'c'];
  wanted.project.entities.p.backlogTaskIds = ['a', 'done', 'b'];
  expect(last).toStrictEqual(wanted);
  validate(last);
  expect(s).toStrictEqual(before);
});

test('null DONE appends exactly once; only a separate updateTask changes completion', () => {
  const op = meta(toRegular, 'b');
  const payload = returning({ target: 'DONE' });
  const moved = apply(base, op, payload);
  expect(moved.project.entities.p.taskIds).toEqual(['main', 'b']);
  expect(moved.project.entities.p.backlogTaskIds).toEqual(['a', 'done', 'c']);
  expect(moved.task).toStrictEqual(base.task);
  expect(apply(moved, op, payload)).toStrictEqual(moved);
  expect(() => apply(moved, op, returning({}))).toThrow('REFERENCE');
  const timestamp = 1718352000000;
  const update = { ...meta('[Task Shared] updateTask', 'b'), opType: 'UPD', timestamp };
  const done = apply(moved, update, {
    actionPayload: { task: { id: 'b', changes: { isDone: true } } }, entityChanges: [],
  });
  expect(done.task.entities.b).toMatchObject({ isDone: true, doneOn: timestamp });
  expect(done.project).toStrictEqual(moved.project);
  validate(done);
});

test('UNDONE prepends and a DONE anchor overrides append without restamping a completed task', () => {
  const s = structuredClone(base);
  Object.assign(s.task.entities.main, { isDone: true, doneOn: 10 });
  Object.assign(s.task.entities.done, { doneOn: 5, wontDoOn: 5 });
  const first = apply(s, meta(toRegular, 'a'), returning({ taskId: 'a' }));
  expect(first.project.entities.p.taskIds).toEqual(['a', 'main']);
  const last = apply(first, meta(toRegular, 'done'), returning({ taskId: 'done', target: 'DONE' }));
  expect(last.task).toStrictEqual(s.task);
  const next = apply(last, meta(toRegular, 'b'), returning({ target: 'DONE', afterTaskId: 'main' }));
  expect(next.project.entities.p.taskIds).toEqual(['a', 'main', 'b', 'done']);
  expect(next.task).toStrictEqual(s.task);
  const back = apply(next, meta(toBacklog, 'done'), body({ taskId: 'done', afterTaskId: null }));
  expect(back.project.entities.p.backlogTaskIds).toEqual(['done', 'c']);
  expect(back.task).toStrictEqual(s.task);
  validate(back);
});

test('one PROJECT update appends every confirmed backlog row in order, even after disabling backlog', () => {
  const s = withFamily();
  const change = moveAllBacklogToRegular(s, 'p', ['a', 'done', 'b', 'c']);
  expect(change).toStrictEqual({ ...all, payload: whole });
  expect(s).toStrictEqual(withFamily());
  for (const enabled of [true, false]) {
    s.project.entities.p.isEnableBacklog = enabled;
    const wanted = structuredClone(s);
    wanted.project.entities.p.taskIds = ['main', 'a', 'done', 'b', 'c'];
    wanted.project.entities.p.backlogTaskIds = [];
    const moved = apply(s, { ...all, entityIds: ['p'] }, whole);
    expect(moved).toStrictEqual(wanted);
    expect(apply(moved, change, change.payload)).toStrictEqual(wanted);
    validate(moved);
  }
});

test('keyboard skips hidden rows with the asymmetric left/right edge rules of SP', () => {
  const s = structuredClone(base);
  s.project.entities.p.backlogTaskIds = ['done', 'a', 'b', 'c'];
  const payload = body({ taskId: 'a', doneBacklogTaskIds: ['a'] });
  expect(applyBacklog(s, meta(up, 'a'), payload)).toEqual(base);
  expect(applyBacklog(s, meta(down, 'a'), payload)).toEqual(s);
});

test('deleting a reordered task from the backlog leaves no slot for stale moves to resurrect', () => {
  const create = commands.create_task.prepare(base, { expectedSeq: 1, projectId: 'p', title: 'New' });
  const id = create.entityId;
  const added = apply(base, create, create.payload);
  const transfer = commands.move_to_backlog.prepare(added, { expectedSeq: 2, id });
  const queued = apply(added, transfer, transfer.payload);
  const move = reorderBacklog(queued, id, 'b');
  const next = applyBacklog(queued, move, move.payload);
  const del = commands.delete_task.prepare(next, { expectedSeq: 4, id, title: 'New' });
  const cleaned = apply(next, del, del.payload);
  validate(cleaned);
  expect(cleaned.project).toEqual(base.project);
  expect(cleaned.task.entities[id]).toBeUndefined();
  expect(() => applyBacklog(cleaned, move, move.payload)).toThrow('REFERENCE');
});

test('rejects unknown actions, forged metadata, mismatched shapes and undeclared changes', () => {
  const op = meta(move, 'b');
  const payload = body({ afterTaskId: null });
  for (const patch of [
    { actionType: '[Project] Move Task to unknown list' },
    { entityType: 'PROJECT' }, { opType: 'UPD' },
  ]) expect(() => applyBacklog(base, { ...op, ...patch }, payload)).toThrow('UNSUPPORTED');
  for (const patch of [
    { entityId: 'p' }, { entityId: undefined }, { entityIds: [] }, { entityIds: ['a'] },
    { entityIds: ['b', 'a'] }, { entityIds: ['b', 'b'] },
  ]) expect(() => applyBacklog(base, { ...op, ...patch }, payload)).toThrow('REFERENCE');
  for (const invalid of [
    body({}), body({ doneBacklogTaskIds: open }), body({ afterTaskId: '' }),
    body({ afterTaskId: 'constructor' }), body({ afterTaskId: null, type: up }),
    { ...payload, entityChanges: [{}] }, { ...payload, meta: {} },
  ]) expect(() => applyBacklog(base, op, invalid)).toThrow('DELTA');
  expect(() => applyBacklog(base, meta(up, 'b'), payload)).toThrow('DELTA');
  expect(() => applyBacklog(base, op, body({ workContextId: 'q', afterTaskId: null }))).toThrow('REFERENCE');
});

test('transfer metadata, payload and singleton footprint must describe the same action and entity', () => {
  for (const [op, payload] of [
    [meta(toBacklog, 'main'), body({ taskId: 'main', afterTaskId: 'a' })],
    [meta(toRegular, 'b'), returning({})],
    [all, whole],
  ] as const) {
    expect(backlogTypes).toContain(op.actionType);
    const bulk = op.actionType === moveAll;
    const other = bulk ? 'b' : 'p';
    for (const patch of [{ entityType: bulk ? 'TASK' : 'PROJECT' }, { opType: bulk ? 'MOV' : 'UPD' }])
      expect(() => apply(base, { ...op, ...patch }, payload)).toThrow('UNSUPPORTED');
    for (const patch of [
      { entityId: other }, { entityId: undefined }, { entityIds: [] },
      { entityIds: [other] }, { entityIds: [op.entityId, other] },
    ]) expect(() => apply(base, { ...op, ...patch }, payload)).toThrow('REFERENCE');
    expect(() => apply(base, op, { ...payload, entityChanges: [{}] })).toThrow('DELTA');
  }
  for (const invalid of [
    body({ afterTaskId: null }), returning({ src: 'DONE' }), returning({ target: 'BACKLOG' }),
    returning({ target: 'VIEW' }), returning({ isDone: true }),
  ]) expect(() => apply(base, meta(toRegular, 'b'), invalid)).toThrow('DELTA');
  for (const invalid of [body({ taskId: 'main' }), returning({ taskId: 'main' })])
    expect(() => apply(base, meta(toBacklog, 'main'), invalid)).toThrow('DELTA');
  for (const actionPayload of [{ projectId: 'p', taskIds: ['b'] }, { id: 'p' }, { projectId: 'constructor' }])
    expect(() => apply(base, all, { actionPayload, entityChanges: [] })).toThrow('DELTA');
});

test('transfers reject stale sources, missing anchors, subtasks, foreign projects and broken lists', () => {
  const s = withFamily();
  for (const taskId of ['absent', 'other', 'child']) {
    expect(() => apply(s, meta(toRegular, taskId), returning({ taskId }))).toThrow('REFERENCE');
    expect(() => apply(s, meta(toBacklog, taskId), body({ taskId, afterTaskId: 'a' }))).toThrow('REFERENCE');
  }
  for (const afterTaskId of ['absent', 'other', 'child', 'b', 'a'])
    expect(() => apply(s, meta(toRegular, 'b'), returning({ afterTaskId }))).toThrow('REFERENCE');
  for (const afterTaskId of ['absent', 'other', 'child', 'main'])
    expect(() => apply(s, meta(toBacklog, 'main'), body({ taskId: 'main', afterTaskId }))).toThrow('REFERENCE');
  expect(() => apply(s, meta(toBacklog, 'b'), body({ afterTaskId: null }))).toThrow('REFERENCE');
  expect(() => apply(s, meta(toRegular, 'b'), returning({ workContextId: 'q' }))).toThrow('REFERENCE');
  expect(s).toStrictEqual(withFamily());
  for (const patch of [
    { isArchived: true }, { isDone: true }, { taskIds: undefined },
    { backlogTaskIds: undefined }, { taskIds: ['main', 'a'] }, { taskIds: ['child', 'main'] },
    { taskIds: ['main', 'other'] }, { backlogTaskIds: ['a', 'a', 'b', 'done', 'c'] },
  ]) {
    const broken = withFamily();
    Object.assign(broken.project.entities.p, patch);
    expect(() => apply(broken, all, whole)).toThrow('REFERENCE');
    expect(() => apply(broken, meta(toRegular, 'b'), returning({}))).toThrow('REFERENCE');
  }
  s.project.entities.p.isEnableBacklog = false;
  expect(() => apply(s, meta(toBacklog, 'main'), body({ taskId: 'main', afterTaskId: null }))).toThrow('REFERENCE');
});

test('prepare requires the full current nonempty backlog and refuses protected families', () => {
  const ids = ['a', 'done', 'b', 'c'];
  for (const stale of [open, ['done', 'a', 'b', 'c'], [...ids, 'other'], ['a', 'b', 'b', 'c']])
    expect(() => moveAllBacklogToRegular(base, 'p', stale)).toThrow('CONFLICT');
  const empty = apply(base, all, whole);
  expect(() => moveAllBacklogToRegular(empty, 'p', [])).toThrow('INVALID_PARAMS');
  expect(() => moveAllBacklogToRegular(empty, 'p', ids)).toThrow('CONFLICT');
  expect(() => moveAllBacklogToRegular(base, 'absent', ids)).toThrow('REFERENCE');
  for (const k of ['done', 'child']) {
    const s = withFamily();
    s.task.entities[k].title = ' sp-TEST-marker';
    expect(() => moveAllBacklogToRegular(s, 'p', ids)).toThrow('FORBIDDEN');
  }
  const s = withFamily();
  s.project.entities.p.isEnableBacklog = false;
  expect(() => moveAllBacklogToRegular(s, 'p', ids)).toThrow('REFERENCE');
});

test('keyboard IDs must be an ordered selection of open backlog rows, full for Top/Bottom', () => {
  for (const doneBacklogTaskIds of [
    [], ['a', 'c'], ['b', 'a'], ['a', 'b', 'b'], ['b', 'done'], ['b', 'main'], ['b', 'other'],
  ]) expect(() => applyBacklog(base, meta(up, 'b'), body({ doneBacklogTaskIds }))).toThrow('REFERENCE');
  for (const type of [top, bottom])
    expect(() => applyBacklog(base, meta(type, 'b'), body({ doneBacklogTaskIds: ['b'] }))).toThrow('REFERENCE');
});

test('cannot insert a nonmember, silently lose an anchor, or move between project lists', () => {
  for (const id of ['main', 'other', 'absent']) {
    expect(() => reorderBacklog(base, 'b', id)).toThrow('REFERENCE');
    expect(() => applyBacklog(base, meta(move, id), body({ taskId: id, afterTaskId: null }))).toThrow('REFERENCE');
    expect(() => applyBacklog(base, meta(move, 'b'), body({ afterTaskId: id }))).toThrow('REFERENCE');
  }
  expect(() => reorderBacklog(base, 'b', 'b')).toThrow('REFERENCE');
  expect(() => reorderBacklog(base, 'main', null)).toThrow('REFERENCE');
  expect(() => reorderBacklog(base, 'absent', null)).toThrow('REFERENCE');
  for (const patch of [
    { isEnableBacklog: false }, { isDone: true }, { isArchived: true }, { backlogTaskIds: undefined },
    { taskIds: undefined }, { taskIds: ['main', 'a'] }, { backlogTaskIds: ['a', 'b', 'b', 'c'] },
  ]) {
    const s = structuredClone(base);
    Object.assign(s.project.entities.p, patch);
    expect(() => reorderBacklog(s, 'b', 'a')).toThrow('REFERENCE');
  }
  for (const id of ['a', 'b']) {
    const s = structuredClone(base);
    s.task.entities[id].parentId = 'main';
    expect(() => reorderBacklog(s, 'b', 'a')).toThrow('REFERENCE');
    s.task.entities[id] = { ...task(id), title: ' SP-TEST-marker' };
    expect(() => reorderBacklog(s, 'b', 'a')).toThrow('FORBIDDEN');
  }
});
