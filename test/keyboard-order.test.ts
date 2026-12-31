import { expect, test, vi } from 'vitest';
import { applyKeyboardOrder as replay, isKeyboardOrder, keyboardOrderTypes } from '../src/keyboard-order';
import { snapshot, validate } from '../src/state';
import * as pinned from '../vendor/reducers.js';
import { group } from './examples';

const date = '2026-03-01';
const timestamp = new Date(`${date}T12:00:00`).getTime();
const children = ['x', 'y', 'z', 'w'];
const regular = ['a', 'done', 'b', 'c', 'parent'];
const open = ['a', 'b', 'c', 'parent'];
const tagged = ['c', 'a', 'done', 'b', 'x'];
const section = ['c', 'b', 'done', 'a', 'back'];
const today = ['a', 'done', 'back', 'parent', 'b', 'c'];
const task = (id: string) => ({
  id, title: id, projectId: id === 'other' ? 'q' : 'p',
  isDone: id === 'done' || id === 'y',
  tagIds: tagged.includes(id) ? ['g'] : [],
  subTaskIds: id === 'parent' ? children : [],
  ...(children.includes(id) && { parentId: 'parent' }),
  ...(id === 'parent' && { repeatCfgId: 'r', created: timestamp }),
  ...(id === 'x' && { notes: 'kept', timeEstimate: 123 }),
  ...(id === 'parent' || id === 'x' ? { timeSpent: 12, timeSpentOnDay: { [date]: 12 } } : {}),
  ...(id === 'back' ? { dueWithTime: new Date('2026-03-02T01:00:00').getTime() } :
    regular.includes(id) && { dueDay: id === 'parent' ? '2026-02-28' : date }),
});
const base = snapshot.parse({
  globalConfig: { misc: { startOfNextDayTime: '03:00' } },
  project: group(
    { id: 'p', title: 'P', taskIds: regular, backlogTaskIds: ['back'] },
    { id: 'q', title: 'Q', taskIds: ['other'], backlogTaskIds: [] },
  ),
  task: group(...[...regular, ...children, 'back', 'other'].map(task)),
  tag: group({ id: 'g', title: 'G', taskIds: tagged }, { id: 'TODAY', title: 'T', taskIds: today }),
  section: group(
    { id: 's', title: 'S', contextType: 'PROJECT', contextId: 'p', taskIds: section },
    { id: 't', title: 'T', contextType: 'TAG', contextId: 'TODAY', taskIds: ['a', 'c', 'b'] },
  ),
  taskRepeatCfg: group({ id: 'r', title: 'Repeat', shouldInheritSubtasks: true }),
  planner: { days: { [date]: ['c', 'a'] } },
});
const up = '[WorkContextMeta] Move Task Up in Today';
const down = '[WorkContextMeta] Move Task Down in Today';
const top = '[WorkContextMeta] Move Task To Top in Today';
const bottom = '[WorkContextMeta] Move Task To Bottom in Today';
const sub = '[Task] Move up';
const rule = '[TaskRepeatCfg] Update TaskRepeatCfg';
const meta = (actionType: string, entityType = 'PROJECT', entityId = 'p') => ({
  actionType, entityType, entityId, entityIds: [entityId], timestamp,
  opType: actionType === rule ? 'UPD' : 'MOV',
});
const body = (actionPayload: object) => ({ actionPayload, entityChanges: [] });
const inList = (fields: object = {}) => body({
  taskId: 'b', workContextType: 'PROJECT', workContextId: 'p', doneTaskIds: open, ...fields,
});
const child = body({ id: 'z', parentId: 'parent' });

test.each([
  [sub, 'z', ['x', 'z', 'y', 'w']],
  ['[Task] Move down', 'z', ['x', 'y', 'w', 'z']],
  ['[Task] Move to top', 'z', ['z', 'x', 'y', 'w']],
  ['[Task] Move to bottom', 'x', ['y', 'z', 'w', 'x']],
  [sub, 'x', children],
  ['[Task] Move down', 'w', children],
] as const)('%s reorders siblings including completed ones (%s)', (type, id, order) => {
  const wanted = structuredClone(base);
  wanted.task.entities.parent.subTaskIds = [...order];
  const payload = body({ id, parentId: 'parent' });
  expect(isKeyboardOrder(type, payload)).toBe(true);
  const next = replay(base, meta(type, 'TASK', id), payload);
  validate(next);
  expect(next).toStrictEqual(wanted);
  expect(base.task.entities.parent.subTaskIds).toEqual(children);
});

test.each([
  [up, 'b', open, ['b', 'a', 'done', 'c', 'parent'], ['b', 'c', 'done', 'a', 'back']],
  [down, 'b', open, ['a', 'done', 'c', 'b', 'parent'], ['c', 'done', 'a', 'b', 'back']],
  [top, 'b', open, ['b', 'a', 'done', 'c', 'parent'], ['b', 'c', 'done', 'a', 'back']],
  [bottom, 'a', open, ['done', 'b', 'c', 'parent', 'a'], ['c', 'b', 'done', 'back', 'a']],
  [up, 'c', ['a', 'c'], ['c', 'a', 'done', 'b', 'parent'], section],
  [down, 'a', ['a', 'c'], ['done', 'b', 'c', 'a', 'parent'], section],
  [up, 'done', open, ['done', 'a', 'b', 'c', 'parent'], ['c', 'done', 'b', 'a', 'back']],
  [up, 'b', ['b'], ['b', 'a', 'done', 'c', 'parent'], ['b', 'c', 'done', 'a', 'back']],
  [down, 'b', ['b'], regular, section],
] as const)('%s: project and section each use their own order (%s, %j)', (type, taskId, doneTaskIds, order, local) => {
  const wanted = structuredClone(base);
  wanted.project.entities.p.taskIds = [...order];
  Object.assign((wanted.section as ReturnType<typeof group>).entities.s, { taskIds: local });
  const payload = inList({ taskId, doneTaskIds });
  expect(isKeyboardOrder(type, payload)).toBe(true);
  const next = replay(base, { ...meta(type), entityIds: undefined }, payload);
  validate(next);
  expect(next).toStrictEqual(wanted);
  expect(base.project.entities.p.taskIds).toEqual(regular);
});

test.each([
  [up, 'x', ['c', 'a', 'done', 'x', 'b']],
  [down, 'a', ['c', 'done', 'b', 'a', 'x']],
  [top, 'x', ['x', 'c', 'a', 'done', 'b']],
  [bottom, 'c', ['a', 'done', 'b', 'x', 'c']],
] as const)('%s: tag shows a child independently of its untagged parent', (type, taskId, order) => {
  const payload = inList({ taskId, workContextType: 'TAG', workContextId: 'g', doneTaskIds: ['c', 'a', 'b', 'x'] });
  const wanted = structuredClone(base);
  wanted.tag.entities.g.taskIds = [...order];
  expect(replay(base, meta(type, 'TAG', 'g'), payload)).toStrictEqual(wanted);
});

test('a done-only context accepts an empty open list; omitted sections stay absent', () => {
  const s = structuredClone(base);
  delete s.section;
  delete s.taskRepeatCfg;
  delete s.task.entities.parent.repeatCfgId;
  for (const id of regular) s.task.entities[id].isDone = true;
  const next = replay(s, meta(top), inList({ doneTaskIds: [] }));
  expect(next.project.entities.p.taskIds).toEqual(['b', 'a', 'done', 'c', 'parent']);
  expect(next).not.toHaveProperty('section');
  expect(next).not.toHaveProperty('taskRepeatCfg');
});

test('TODAY: replay uses the original logical day, handles timed rows, sections and the separate planner snapshot', () => {
  const a = { workContextType: 'TAG', workContextId: 'TODAY' };
  const op = meta(up, 'TAG', 'TODAY');
  const next = replay(base, op, inList({ ...a, doneTaskIds: ['a', 'back', 'b', 'c'] }));
  expect(next.tag.entities.TODAY.taskIds).toEqual(['a', 'done', 'b', 'back', 'parent', 'c']);
  expect(next.section).toMatchObject({ entities: { t: { taskIds: ['a', 'b', 'c'] }, s: { taskIds: section } } });
  expect(next.planner).toEqual(base.planner);
  const planner = replay(base, op, inList({ ...a, doneTaskIds: ['a', 'done', 'b', 'c'] }));
  expect(planner.tag.entities.TODAY.taskIds).toEqual(['a', 'b', 'done', 'back', 'parent', 'c']);
  expect(planner.task).toEqual(base.task);
  for (const doneTaskIds of [['a', 'parent', 'b'], ['a', 'done', 'b'], ['a', 'b', 'other']])
    expect(() => replay(base, op, inList({ ...a, doneTaskIds }))).toThrow('REFERENCE');
  expect(() => replay(base, op, inList({ ...a, taskId: 'parent', doneTaskIds: ['parent'] }))).toThrow('REFERENCE');
  const stale = structuredClone(base);
  stale.tag.entities.TODAY.taskIds!.push('missing');
  expect(() => replay(stale, op, inList({ ...a, doneTaskIds: ['a', 'b'] }))).toThrow('REFERENCE');
});

test('strict action/metadata pairing and exact envelope; unknown transitions stay blocked', () => {
  expect(keyboardOrderTypes).toHaveLength(8);
  const op = meta(sub, 'TASK', 'z');
  for (const [m, payload] of [[op, child], [meta(up), inList()]] as const) {
    for (const patch of [{ actionType: 'constructor' }, { entityType: 'TAG' }, { opType: 'UPD' }])
      expect(() => replay(base, { ...m, ...patch }, payload)).toThrow('UNSUPPORTED');
    for (const patch of [
      { entityId: undefined }, { entityId: 'parent' }, { entityIds: [] }, { entityIds: ['b'] },
      { entityIds: [m.entityId, 'extra'] }, { entityIds: [m.entityId, m.entityId] },
    ]) expect(() => replay(base, { ...m, ...patch }, payload)).toThrow('REFERENCE');
    for (const invalid of [
      null, payload.actionPayload, { ...payload, entityChanges: [{}] }, { ...payload, unexpected: 0 },
      body({ ...payload.actionPayload, type: down }), body({ ...payload.actionPayload, meta: {} }),
    ]) expect(() => replay(base, m, invalid)).toThrow('DELTA');
  }
  for (const invalid of [inList(), body({ id: 'z' }), body({ id: 'z', parentId: 'prototype' })])
    expect(() => replay(base, op, invalid)).toThrow('DELTA');
  for (const invalid of [
    child, inList({ workContextType: 'BOARD' }), inList({ taskId: ' ' }),
    inList({ doneTaskIds: ['__proto__'] }), inList({ doneTaskIds: null }), inList({ afterTaskId: null }),
  ]) expect(() => replay(base, meta(up), invalid)).toThrow('DELTA');
});

test('rejects stale siblings, invalid task trees, wrong projects, invalid tags and hidden children', () => {
  const op = meta(sub, 'TASK', 'z');
  for (const parentId of ['a', 'z', 'missing'])
    expect(() => replay(base, op, body({ id: 'z', parentId }))).toThrow('HIERARCHY');
  for (const patch of [{ parentId: 'a' }, { projectId: 'q' }, { subTaskIds: ['x'] }]) {
    const s = structuredClone(base);
    Object.assign(s.task.entities.z, patch);
    expect(() => replay(s, op, child)).toThrow('HIERARCHY');
  }
  for (const taskId of ['x', 'other', 'missing', 'back'])
    expect(() => replay(base, meta(up), inList({ taskId }))).toThrow('REFERENCE');
  for (const patch of [{ isArchived: true }, { isDone: true }, { backlogTaskIds: ['a', 'back'] }]) {
    const s = structuredClone(base);
    Object.assign(s.project.entities.p, patch);
    expect(() => replay(s, meta(up), inList())).toThrow('REFERENCE');
  }
  const s = structuredClone(base);
  const tag = inList({ taskId: 'x', workContextType: 'TAG', workContextId: 'g', doneTaskIds: ['x'] });
  s.task.entities.x.nestedUnderId = 'y';
  expect(() => replay(s, meta(up, 'TAG', 'g'), tag)).toThrow('UNSUPPORTED');
  delete s.task.entities.x.nestedUnderId;
  s.tag.entities.g.taskIds!.push('parent');
  expect(() => replay(s, meta(up, 'TAG', 'g'), tag)).toThrow('REFERENCE');
  s.task.entities.parent.tagIds.push('g');
  expect(() => replay(s, meta(up, 'TAG', 'g'), tag)).toThrow('REFERENCE');
});

test('doneTaskIds must agree with the order and membership of open rows', () => {
  for (const doneTaskIds of [
    [], ['a', 'c'], ['b', 'a'], ['b', 'b'], ['b', 'done'], ['b', 'back'], ['b', 'missing'], ['b', 'other'],
  ]) expect(() => replay(base, meta(up), inList({ doneTaskIds }))).toThrow('REFERENCE');
  for (const type of [top, bottom])
    expect(() => replay(base, meta(type), inList({ doneTaskIds: ['b'] }))).toThrow('REFERENCE');
});

test('local auto-inheritance is replayed only as a separate exact template update for the newest live instance', () => {
  const s = structuredClone(base);
  Object.assign(s.task.entities.done, { repeatCfgId: 'r', created: timestamp + 86_400_000 });
  const next = replay(s, meta(sub, 'TASK', 'z'), child);
  expect(next.taskRepeatCfg).toEqual(s.taskRepeatCfg);
  const rows = [{ title: 'x', notes: 'kept', timeEstimate: 123 }, { title: 'z' }, { title: 'y' }, { title: 'w' }];
  const update = (subTaskTemplates: unknown) => body({
    taskRepeatCfg: { id: 'r', changes: { subTaskTemplates } }, isAskToUpdateAllTaskInstances: false,
  });
  const op = meta(rule, 'TASK_REPEAT_CFG', 'r');
  expect(isKeyboardOrder(rule, update(rows))).toBe(true);
  expect(isKeyboardOrder(rule, body({ taskRepeatCfg: { id: 'r', changes: { isPaused: true } } }))).toBe(false);
  const wanted = structuredClone(next);
  wanted.taskRepeatCfg!.entities.r.subTaskTemplates = rows;
  expect(replay(next, op, update(rows))).toStrictEqual(wanted);
  delete next.task.entities.done.repeatCfgId;
  expect(replay(next, op, update(rows)).taskRepeatCfg).toEqual(wanted.taskRepeatCfg);
  expect(() => replay(s, op, update(rows))).toThrow('REFERENCE');
  expect(() => replay(next, op, update(rows.slice(1)))).toThrow('REFERENCE');
  expect(() => replay(next, { ...op, entityIds: ['parent'] }, update(rows))).toThrow('REFERENCE');
  expect(() => replay(next, { ...op, opType: 'MOV' }, update(rows))).toThrow('UNSUPPORTED');
  expect(() => replay(next, op, update([{ title: 'x', taskId: 'x' }]))).toThrow('DELTA');
  next.taskRepeatCfg!.entities.r.disableAutoUpdateSubtasks = true;
  expect(() => replay(next, op, update(rows))).toThrow('REFERENCE');
});

test('a reducer changing only project order without its section fails the full-state check', () => {
  const projects = structuredClone(base.project);
  projects.entities.p.taskIds = ['b', 'a', 'done', 'c', 'parent'];
  const reducer = vi.spyOn(pinned, 'reduce').mockReturnValueOnce({ ...base, tasks: base.task, projects });
  try {
    expect(() => replay(base, meta(up), inList())).toThrow('REDUCER');
  } finally {
    reducer.mockRestore();
  }
});
