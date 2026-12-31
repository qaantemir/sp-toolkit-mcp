import { expect, test, vi } from 'vitest';
import { applyRepeatBulk, repeatBulkTypes } from '../src/repeat-bulk';
import { snapshot, validate, type State } from '../src/state';
import * as pinned from '../vendor/reducers.js';
import { fixture, group } from './examples';

const update = '[TaskRepeatCfg] Update multiple TaskRepeatCfgs';
const remove = '[TaskRepeatCfg] Delete TaskRepeatCfg';
const removeMany = '[TaskRepeatCfg] Delete multiple TaskRepeatCfgs';
const skip = '[TaskRepeatCfg] Delete Single Instance';
const keys = ['c', 'a'];
const pause = { ids: keys, changes: { isPaused: true } };
const exception = { repeatCfgId: 'a', dateStr: '2028-02-29' };

function initial() {
  const s = snapshot.parse(fixture());
  const rule = (id: string) => ({
    ...pinned.DEFAULT_TASK_REPEAT_CFG, id, title: `Rule ${id}`, projectId: 'INBOX_PROJECT',
    tagIds: ['g'], repeatCycle: 'DAILY', startDate: '2028-02-01',
    lastTaskCreationDay: '2028-02-01', lastTaskCreation: Date.UTC(2028, 1, 1, 12),
  });
  s.taskRepeatCfg = { ...group(rule('a'), rule('b'), rule('c')), __modelVersion: 1 };
  s.project.ids.push('p');
  s.project.entities.p = { id: 'p', title: 'Target', taskIds: [], backlogTaskIds: [] };
  s.task.entities.t.repeatCfgId = 'b';
  return s;
}

function meta(actionType: string, entityIds: string[]) {
  return {
    actionType, entityType: 'TASK_REPEAT_CFG', entityId: entityIds[0], entityIds,
    opType: actionType === remove || actionType === removeMany ? 'DEL' : 'UPD',
  };
}
const wire = (actionPayload: object) => ({ actionPayload, entityChanges: [] });
function replay(s: State, type: string, targets: string[], action: object) {
  expect(repeatBulkTypes).toContain(type);
  const op = meta(type, targets);
  const next = applyRepeatBulk(s, op, wire(action));
  validate(next);
  if (targets.length === 1)
    expect(applyRepeatBulk(s, { ...op, entityIds: undefined }, wire(action))).toStrictEqual(next);
  return next;
}

test('bulk pause keeps the resume day, cursor, original order and existing task copies', () => {
  const s = initial();
  const rules = s.taskRepeatCfg!;
  rules.entities.a.resumeOnDay = '2028-03-01';
  rules.entities.c.deletedInstanceDates = ['2028-02-16'];
  s.task.entities.t.repeatCfgId = 'a';
  const before = structuredClone(s);
  const paused = replay(s, update, keys, pause);
  const expected = structuredClone(before);
  expected.taskRepeatCfg!.entities.a.isPaused = true;
  expected.taskRepeatCfg!.entities.c.isPaused = true;
  expect(paused).toStrictEqual(expected);
  expect(s).toStrictEqual(before);
  expect(replay(paused, update, keys, { ids: keys, changes: { isPaused: false } })).toStrictEqual(before);
});

test('a project edit affects only the selected templates, including a tagged rule without a project', () => {
  const s = initial();
  const move = replay(s, update, keys, { ids: keys, changes: { projectId: 'p' } });
  expect(move.taskRepeatCfg!.ids.map((k) => move.taskRepeatCfg!.entities[k].projectId))
    .toEqual(['p', 'INBOX_PROJECT', 'p']);
  const tagged = replay(move, update, ['a'], { ids: ['a'], changes: { projectId: null } });
  expect(tagged.taskRepeatCfg!.entities.a).toMatchObject({ projectId: null, tagIds: ['g'] });
  expect(tagged.taskRepeatCfg!.entities.c.projectId).toBe('p');
  expect(tagged.project).toBe(s.project);
  expect(tagged.task).toBe(s.task);
});

test('single, narrowed bulk and multi-delete retain unselected rules, tasks and archives', () => {
  const s = initial();
  s.archiveYoung!.task.entities.a.repeatCfgId = 'b';
  const single = replay(s, remove, ['a'], { id: 'a' });
  expect(single.taskRepeatCfg!.ids).toEqual(['b', 'c']);
  expect(single.taskRepeatCfg!.entities.a).toBeUndefined();
  expect(replay(s, removeMany, ['a'], { ids: ['a'] })).toStrictEqual(single);
  const next = replay(s, removeMany, keys, { ids: keys });
  expect(next).toStrictEqual({
    ...s,
    taskRepeatCfg: { ...group(s.taskRepeatCfg!.entities.b), __modelVersion: 1 },
  });
  expect(s.taskRepeatCfg!.ids).toEqual(['a', 'b', 'c']);
});

test('legacy UPD appends an exception once in journal order and never deletes or reschedules a task', () => {
  const s = initial();
  s.task.entities.t.repeatCfgId = 'a';
  const later = { ...exception, dateStr: '2028-03-03' };
  const first = replay(s, skip, ['a'], later);
  const second = replay(first, skip, ['a'], exception);
  const expected = structuredClone(s);
  expected.taskRepeatCfg!.entities.a.deletedInstanceDates = [later.dateStr, exception.dateStr];
  expect(second).toStrictEqual(expected);
  expect(replay(second, skip, ['a'], later)).toStrictEqual(second);
  expect(first.taskRepeatCfg!.entities.a.deletedInstanceDates).toEqual([later.dateStr]);
  expect(s.taskRepeatCfg!.entities.a.deletedInstanceDates).toBeUndefined();
});

test.each(['active', 'young', 'old', 'cached'])('deletion refuses a %s reference, including the last bulk target', (where) => {
  const s = initial();
  const archived = s.archiveYoung!.task.entities.a;
  if (where === 'active') s.task.entities.b.repeatCfgId = 'a';
  if (where === 'young') archived.repeatCfgId = 'a';
  if (where === 'old') s.archiveOld!.task = group({ ...archived, id: 'old', repeatCfgId: 'a' });
  if (where === 'cached') archived.subTasks = [{ id: 'child', repeatCfgId: 'a' }];
  const before = structuredClone(s);
  expect(() => replay(s, remove, ['a'], { id: 'a' })).toThrow('REFERENCE');
  expect(() => replay(s, removeMany, keys, { ids: keys })).toThrow('REFERENCE');
  expect(s).toStrictEqual(before);
});

test('missing slices, broken indices and unknown cached task shapes cannot prove isolation', () => {
  const s = initial();
  const drop = (state: State) => replay(state, remove, ['a'], { id: 'a' });
  for (const key of ['archiveOld', 'archiveYoung', 'taskRepeatCfg'])
    expect(() => drop({ ...s, [key]: undefined })).toThrow('MISSING_SLICE');
  s.archiveOld!.task.ids.push('missing');
  expect(() => drop(s)).toThrow('REFERENCE');
  s.archiveOld!.task.ids.pop();
  s.archiveYoung!.task.entities.a.subTasks = [{ id: 'child', subTasks: [{}] }];
  expect(() => drop(s)).toThrow('UNSUPPORTED');
  s.taskRepeatCfg!.ids = ['a', 'a', 'c'];
  expect(() => replay(s, update, keys, pause)).toThrow('REFERENCE');
});

test('all four forms bind their own action, operation kind, scalar and ordered footprint', () => {
  const s = initial();
  for (const [type, targets, action, sameKind] of [
    [update, keys, pause, skip], [remove, ['a'], { id: 'a' }, removeMany],
    [removeMany, keys, { ids: keys }, remove], [skip, ['a'], exception, update],
  ] as const) {
    const op = meta(type, [...targets]);
    const payload = wire(action);
    expect(() => applyRepeatBulk(s, { ...op, actionType: sameKind }, payload)).toThrow('DELTA');
    for (const override of [
      { entityType: 'TASK' }, { opType: op.opType === 'DEL' ? 'UPD' : 'DEL' },
      { actionType: 'constructor' }, { actionType: '[Task Shared] deleteTaskRepeatCfg' },
    ])
      expect(() => applyRepeatBulk(s, { ...op, ...override }, payload)).toThrow('UNSUPPORTED');
    for (const override of [
      { entityId: undefined }, { entityId: 'b' }, { entityIds: [] }, { entityIds: ['b'] },
      { entityIds: [...targets, 'b'] }, { entityIds: [targets[0], targets[0]] },
      ...(targets.length > 1 ? [{ entityIds: undefined }, { entityIds: ['c'] }, { entityIds: ['a', 'c'] }] : []),
    ])
      expect(() => applyRepeatBulk(s, { ...op, ...override }, payload)).toThrow('REFERENCE');
    for (const bad of [
      action, { actionPayload: action }, { ...payload, entityChanges: [{}] },
      { ...payload, extra: true }, wire({ ...action, meta: {} }), wire({ ...action, type }),
    ])
      expect(() => applyRepeatBulk(s, op, bad)).toThrow('DELTA');
  }
});

test('empty, duplicate, unsafe, oversized and missing targets reject the whole operation', () => {
  const s = initial();
  for (const ids of [[], ['a', 'a'], [' '], ['constructor'], ['prototype'], ['__proto__'], ['null'], ['undefined'],
    ['x'.repeat(256)], Array.from({ length: 1001 }, (_, i) => String(i))]) {
    expect(() => replay(s, update, ids, { ...pause, ids })).toThrow('DELTA');
    expect(() => replay(s, removeMany, ids, { ids })).toThrow('DELTA');
  }
  const ids = ['a', 'absent'];
  expect(() => replay(s, update, ids, { ...pause, ids })).toThrow('REFERENCE');
  expect(() => replay(s, removeMany, ids, { ids })).toThrow('REFERENCE');
  expect(() => replay(s, remove, ['absent'], { id: 'absent' })).toThrow('REFERENCE');
  expect(() => replay(s, skip, ['absent'], { ...exception, repeatCfgId: 'absent' })).toThrow('REFERENCE');
  expect(s).toStrictEqual(initial());
});

test('bulk does not accept unverified patches, project references or a corrupt pause pair', () => {
  const s = initial();
  const edit = (changes: object) => replay(s, update, keys, { ids: keys, changes });
  for (const changes of [
    {}, { id: 'b' }, { isPaused: 1 }, { isPaused: undefined }, { isPaused: true, extra: 1 },
    { isPaused: true, projectId: 'p' }, { title: 'Unconfirmed' },
    { resumeOnDay: '2028-03-01' }, { tagIds: [] }, { projectId: 'constructor' },
    { deletedInstanceDates: [] }, { lastTaskCreationDay: '2028-03-01' },
  ])
    expect(() => edit(changes)).toThrow('DELTA');
  expect(() => replay(s, update, keys, { ...pause, clearedFields: ['resumeOnDay'] })).toThrow('DELTA');
  expect(() => edit({ projectId: 'missing' })).toThrow('REFERENCE');
  s.project.entities.p.isArchived = true;
  expect(() => edit({ projectId: 'p' })).toThrow('REFERENCE');
  s.tag.ids.push('TODAY');
  s.tag.entities.TODAY = { id: 'TODAY', title: 'Today' };
  for (const tagIds of [[], ['missing'], ['g', 'g'], ['TODAY']]) {
    s.taskRepeatCfg!.entities.a.tagIds = tagIds;
    expect(() => edit({ projectId: null })).toThrow('REFERENCE');
  }
  s.taskRepeatCfg!.entities.a.resumeOnDay = 'not-a-day';
  expect(() => edit({ isPaused: true })).toThrow('UNSUPPORTED');
  expect(s.taskRepeatCfg!.entities.c.isPaused).toBe(false);
});

test('skip refuses impossible dates, corrupt previous lists and ambiguous fields', () => {
  const s = initial();
  for (const dateStr of ['2027-02-29', '2028-2-29', '2028-02-29T00:00:00Z', null])
    expect(() => replay(s, skip, ['a'], { ...exception, dateStr })).toThrow('DELTA');
  expect(() => replay(s, skip, ['a'], { ...exception, id: 'a' })).toThrow('DELTA');
  for (const list of [null, '2028-02-01', ['invalid'], [exception.dateStr, exception.dateStr]]) {
    s.taskRepeatCfg!.entities.a.deletedInstanceDates = list;
    expect(() => replay(s, skip, ['a'], exception)).toThrow('SNAPSHOT');
  }
});

test('a dropped update, an unexpected side effect or a reducer exception cannot publish state', () => {
  const s = initial();
  const original = pinned.reduce;
  const spy = vi.spyOn(pinned, 'reduce');
  try {
    spy.mockImplementationOnce((root) => root);
    expect(() => replay(s, update, keys, pause)).toThrow('REDUCER');
    spy.mockImplementationOnce((root, action) => ({ ...original(root, action), tasks: group() }));
    expect(() => replay(s, removeMany, keys, { ids: keys })).toThrow('REDUCER');
    spy.mockImplementationOnce(() => { throw Error('private data'); });
    expect(() => replay(s, skip, ['a'], exception)).toThrow(/^REDUCER$/);
  } finally {
    spy.mockRestore();
  }
  expect(s).toStrictEqual(initial());
});
