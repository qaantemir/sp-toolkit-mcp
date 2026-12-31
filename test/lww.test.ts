import { expect, test } from 'vitest';
import { apply, snapshot, validate } from '../src/state';
import { createHabit, deleteHabit, setHabit } from '../src/habits';
import { fixture, group } from './examples';

const initial = snapshot.parse(fixture());
const meta = (entityType: string, entityId: string) => ({
  entityType, entityId, actionType: `[${entityType}] LWW Update`, opType: 'UPD',
});
const patch = (actionPayload: object) => ({ actionPayload, entityChanges: [], lwwUpdateMode: 'patch' });
const replace = (actionPayload: object) => ({ ...patch(actionPayload), lwwUpdateMode: 'replace' });
const op = meta('TASK', 't');

function replay(...inputs: Parameters<typeof apply>) {
  const before = structuredClone(inputs);
  const next = apply(...inputs);
  expect(inputs).toStrictEqual(before);
  return next;
}

test('LWW task patch preserves unrelated fields and reverses membership, replace clears priority', () => {
  const first = apply(initial, op, patch({ id: 't', title: 'Edited', tagIds: [], priority: 2 }));
  expect(first.tag.entities.g.taskIds).toEqual([]);
  expect(first.task.entities.t).toEqual({
    ...initial.task.entities.t, title: 'Edited', tagIds: [], priority: 2, modified: expect.any(Number),
  });
  const second = apply(first, op, replace(initial.task.entities.t));
  expect(second.tag).toEqual(initial.tag);
  expect(second.task.entities.t).toEqual({ ...initial.task.entities.t, modified: expect.any(Number) });
  const cleared = replay(first, op, { ...patch({ id: 't' }), clearedFields: ['priority'] });
  expect(cleared.task.entities.t.priority).toBeUndefined();
  expect(cleared.task.entities.t.title).toBe('Edited');
  expect(initial.task.entities.t.title).toBe('Synthetic');
});

test('LWW completion and reopening require a consistent timestamp and preserve unrelated data', () => {
  const edited = apply(initial, op, patch({id:'t', isDone:true, doneOn:123}));
  expect(edited.task.entities.t.doneOn).toBe(123);
  expect(() => apply(edited, op, {...patch({id:'t'}),clearedFields:['doneOn']})).toThrow('DELTA');
  const reopened = apply(edited, op, {...patch({id:'t',isDone:false}),clearedFields:['doneOn']});
  expect(reopened.task.entities.t.doneOn).toBeUndefined();
  expect(reopened.task.entities.b).toEqual(initial.task.entities.b);
  expect(() => apply(initial, meta('PROJECT','INBOX_PROJECT'),
    replace({id:'INBOX_PROJECT', title:'New', taskIds:['t'],backlogTaskIds:['b'],noteIds:['n']}))).toThrow('UNSUPPORTED');
});

test('LWW refuses edits that require checking parent and child totals together', () => {
  const base = structuredClone(initial);
  base.task.entities.t.subTaskIds = ['b'];
  base.task.entities.b.parentId = 't';
  base.project.entities.INBOX_PROJECT.backlogTaskIds = [];
  validate(base);
  const before = structuredClone(base);
  expect(() => apply(base, meta('TASK', 'b'), patch({ id: 'b', timeEstimate: 5000 }))).toThrow('HIERARCHY');
  expect(() => apply(base, op, patch({ id: 't', isDone: true, doneOn: 123 }))).toThrow('HIERARCHY');
  expect(base).toStrictEqual(before);
});

test('LWW note changes synchronize Today order and project membership in both directions', () => {
  const note = meta('NOTE', 'n');
  const pinned = apply(initial, note, patch({ id: 'n', isPinnedToToday: true, projectId: null }));
  expect(pinned.note?.todayOrder).toEqual(['n']);
  expect(pinned.project.entities.INBOX_PROJECT.noteIds).toEqual([]);
  const moved = apply(pinned, note, patch({
    id: 'n', content: 'Revision', projectId: 'INBOX_PROJECT', isPinnedToToday: false,
  }));
  expect(moved.note?.todayOrder).toEqual([]);
  expect(moved.note?.entities.n.content).toBe('Revision');
  expect(moved.project).toEqual(initial.project);
  expect(() => apply(initial, note, patch({id:'n', projectId:'missing'}))).toThrow('REFERENCE');
});

test('LWW moves a pinned note to the project tail without moving it in Today until repinned', () => {
  const base = structuredClone(initial);
  const inbox = base.project.entities.INBOX_PROJECT;
  inbox.noteIds = ['z', 'n', 'a'];
  base.project.ids.push('p');
  base.project.entities.p = { id: 'p', title: 'Other', taskIds: [], backlogTaskIds: [], noteIds: ['y', 'b'] };
  const pinned = (id: string, projectId = inbox.id) => ({
    id, projectId, content: id, isPinnedToToday: true, created: 1, modified: 2,
  });
  base.note = {
    ...group(pinned('a'), pinned('b', 'p'), pinned('n'), pinned('y', 'p'), pinned('z')),
    todayOrder: ['b', 'z', 'n', 'y', 'a'],
  };
  validate(base);
  const note = meta('NOTE', 'n');
  const moved = replay(base, note, replace({ ...base.note.entities.n, projectId: 'p' }));
  const expected = structuredClone(base);
  expected.project.entities.INBOX_PROJECT.noteIds = ['z', 'a'];
  expected.project.entities.p.noteIds = ['y', 'b', 'n'];
  Object.assign(expected.note!.entities.n, { projectId: 'p', modified: expect.any(Number) });
  expect(moved).toStrictEqual(expected);
  expect(moved.note!.entities.n.modified).not.toBe(base.note.entities.n.modified);

  const unpinned = replay(moved, note, patch({ id: 'n', isPinnedToToday: false }));
  expect(unpinned.note!.todayOrder).toEqual(['b', 'z', 'y', 'a']);
  expect(unpinned.project).toStrictEqual(moved.project);
  const repinned = replay(unpinned, note, patch({ id: 'n', isPinnedToToday: true }));
  expected.note!.todayOrder = ['n', 'b', 'z', 'y', 'a'];
  expect(repinned).toStrictEqual(expected);
});

test('LWW changes tag membership without reordering shared tags or their other tasks', () => {
  const base = structuredClone(initial);
  base.task.entities.t.tagIds = ['g', 'keep'];
  base.task.entities.b.tagIds = ['added', 'g', 'keep'];
  base.task.ids.push('x');
  base.task.entities.x = { id: 'x', title: 'X', projectId: 'INBOX_PROJECT', tagIds: ['keep', 'g', 'added'] };
  base.project.entities.INBOX_PROJECT.taskIds!.push('x');
  base.tag = group(
    { id: 'keep', title: 'Keep', taskIds: ['b', 't', 'x'] },
    { id: 'g', title: 'Tag', taskIds: ['x', 't', 'b'] },
    { id: 'added', title: 'Added', taskIds: ['b', 'x'] },
  );
  validate(base);
  const changed = replay(base, op, patch({ id: 't', tagIds: ['added', 'keep'] }));
  const expected = structuredClone(base);
  Object.assign(expected.task.entities.t, { tagIds: ['added', 'keep'], modified: expect.any(Number) });
  expected.tag.entities.g.taskIds = ['x', 'b'];
  expected.tag.entities.added.taskIds = ['b', 'x', 't'];
  expect(changed).toStrictEqual(expected);

  const reordered = replay(changed, op, replace({ ...changed.task.entities.t, tagIds: ['keep', 'added'] }));
  expected.task.entities.t.tagIds = ['keep', 'added'];
  expect(reordered).toStrictEqual(expected);
});

test('LWW counter replacement preserves type through the action envelope and subsequent writes', () => {
  const add = createHabit(initial, 'Jog', 'timer', { type: 'StopWatch' });
  const base = apply(initial, add, add.payload);
  const row = { ...base.simpleCounter!.entities.timer, countOnDay: { '2026-03-01': 5000 } };
  const { type, ...withoutType } = base.simpleCounter!.entities.timer;
  const preserved = replay(base, meta('SIMPLE_COUNTER', 'timer'), replace({ ...withoutType, title:'Run' }));
  expect(preserved.simpleCounter!.entities.timer).toMatchObject({ type, title:'Run' });
  expect(() => apply(base, meta('SIMPLE_COUNTER','timer'), replace({...row,type:'ClickCounter'}))).toThrow('UNSUPPORTED');
  const edited = apply(base, meta('SIMPLE_COUNTER', 'timer'), replace(row));
  expect(edited.simpleCounter!.entities.timer.type).toBe('StopWatch');
  const update = setHabit(edited, 'timer', '2026-03-02', 9000);
  const next = apply(edited, update, update.payload);
  const remove = deleteHabit(next, 'timer', 'Jog');
  next.simpleCounter!.entities.timer.modified = 1;
  expect(apply(next, remove, remove.payload).simpleCounter).toEqual(initial.simpleCounter);
  next.simpleCounter!.entities.timer.countOnDay['2026-03-01'] = 1;
  expect(() => apply(next, remove, remove.payload)).toThrow('CONFLICT');
});

test.each([
  ['TAG', 'g', 'tag'], ['PROJECT','INBOX_PROJECT','project'], ['TASK_REPEAT_CFG','r','taskRepeatCfg'],
] as const)('LWW %s winner preserves adapter links', (entityType, id, key) => {
  const next = apply(initial, meta(entityType, id), patch({ id, title: 'Winner' }));
  expect(next[key]!.entities[id]).toEqual({
    ...initial[key]!.entities[id], title: 'Winner', modified: expect.any(Number),
  });
});

const body = patch({ id: 't', title: 'Won' });
test.each([
  [{ ...op, opType: 'CRT' }, body],
  [{ ...op, entityType: 'NOTE' }, body],
  [{ ...op, entityId: 'b' }, body],
  [{ ...op, entityIds: ['t', 'b'] }, body],
  [meta('PLANNER', 't'), body],
  [meta('TASK', 'a'), patch({id:'a', title:'Archived'})],
  [op, patch({ title: 'Unbound' })],
  [op, { ...body, entityChanges: [{}] }],
  [op, { ...body, lwwUpdateMode: 'other' }],
  [op, { ...body, projectMoveFootprint: ['t', 'b'] }],
  [op, { ...body, recreatesEntityAfterDelete: true }],
  [op, { ...body, clearedFields: ['id'] }],
  [op, { ...body, clearedFields: ['priority', 'priority'] }],
  [op, { ...patch({id:'t', priority:2}), clearedFields: ['priority'] }],
  [op, { ...replace(initial.task.entities.t), clearedFields: ['priority'] }],
  [op, replace({ id: 't', title: 'Truncated' })],
  [op, patch({ id: 't', projectId: 'other' })],
  [op, patch({ id: 't', tagIds: ['TODAY'] })],
  [op, patch({ id: 't', tagIds: ['absent'] })],
  [op, patch({ id: 't', tagIds: ['g', 'g'] })],
  [op, patch({ id: 't', title: 'Edited', ['__proto__']: { tagIds: [] } })],
  [meta('TAG', 'g'), replace({ ...initial.tag.entities.g, taskIds: [] })],
  [meta('NOTE', 'n'), patch({ id: 'n', projectId: null, isPinnedToToday: false })],
  [meta('NOTE', 'n'), { ...patch({ id: 'n', content: 'Edited' }), clearedFields: ['priority'] }],
  [meta('SIMPLE_COUNTER', 'h'), patch({ id: 'h', countOnDay: { '2026-02-29': 1 } })],
  [meta('SIMPLE_COUNTER', 'h'), patch({ id: 'h', countOnDay: { '0999-12-31': 1 } })],
  [meta('SIMPLE_COUNTER', 'h'), patch({ id: 'h', title: ' Trim ' })],
  [meta('SIMPLE_COUNTER', 'h'), replace({ ...initial.simpleCounter!.entities.h, title: 'x'.repeat(501) })],
  [op, patch({ id: 't', isDone: true })],
  [op, patch({ id: 't', unknown: 1 })],
  [op, patch({ id: 't', timeSpentOnDay: {} })],
] satisfies [Parameters<typeof apply>[1], object][])('refuse unsafe or incomplete winning record %#', (meta, data) => {
  const before = structuredClone([initial, meta, data]);
  expect(() => apply(initial, meta, data)).toThrow(/REFERENCE|DELTA|UNSUPPORTED/);
  expect([initial, meta, data]).toStrictEqual(before);
});
