import { expect, test, vi } from 'vitest';
import { applyContextOrder as replay, contextOrderTypes } from '../src/context-order';
import { snapshot, validate } from '../src/state';
import * as pinned from '../vendor/reducers.js';
import { group } from './examples';

const inbox = 'INBOX_PROJECT';
const projectOrder = '[Project] Update Project Order';
const tagOrder = '[Tag] Update Tag Order';
const projectCfg = '[Project] Update Project Advanced Cfg';
const tagCfg = '[Tag] Update Advanced Config';
const sectionKey = 'worklogExportSettings';
const settings = {
  cols: ['START', 'END', 'TIME_CLOCK'], separateTasksBy: ' | ', groupBy: 'DATE',
  roundWorkTimeTo: null, roundStartTimeTo: '5M', roundEndTimeTo: 'HALF',
};
const advancedCfg = { other: { keep: true }, worklogExportSettings: { ...settings, legacy: 7 } };
const base = snapshot.parse({
  project: group(
    { id: 'a', title: 'A', taskIds: ['t'], backlogTaskIds: ['back'], noteIds: ['n'], advancedCfg },
    { id: 'c', title: 'C', isArchived: true },
    { id: inbox, title: 'Inbox' },
    { id: 'h', title: 'H', isHiddenFromMenu: true },
    { id: 'b', title: 'B' },
    { id: 'd', title: 'D', isArchived: true, isDone: true },
  ),
  tag: group(
    { id: 'TODAY', title: 'Today', taskIds: ['t'], advancedCfg },
    { id: 'g', title: 'G', taskIds: ['t'], advancedCfg },
    { id: 'EM_URGENT', title: 'Urgent', taskIds: [] },
  ),
  task: group(
    { id: 't', title: 'T', projectId: 'a', tagIds: ['g'], dueDay: '2026-03-01' },
    { id: 'back', title: 'Later', projectId: 'a', tagIds: [] },
  ),
  note: { ...group({ id: 'n', content: 'Note', projectId: 'a' }), todayOrder: [] },
  menuTree: { projectTree: [{ k: 'p', id: 'a' }], tagTree: [{ k: 't', id: 'g' }] },
  extra: { untouched: true },
});
const wire = (actionPayload: object) => ({ actionPayload, entityChanges: [] });
const move = (actionType: string, ids: string[]) => ({
  actionType, entityType: actionType === projectOrder ? 'PROJECT' : 'TAG',
  opType: 'MOV', entityId: ids[0], entityIds: ids,
});
const edit = (actionType: string, entityId: string) => ({
  actionType, entityType: actionType === projectCfg ? 'PROJECT' : 'TAG',
  opType: 'UPD', entityId, entityIds: [entityId],
});
const tags = ['g', 'EM_URGENT', 'TODAY'];

test.each([
  [['d', 'a', inbox, 'b', 'c', 'h'], [inbox, 'd', 'a', 'b', 'c', 'h']],
  [['d', 'a', 'b', 'c', 'h'], [inbox, 'd', 'a', 'b', 'c', 'h']],
  [['b', 'a'], [inbox, 'b', 'a', 'c', 'd', 'h']],
  [['b', 'h', 'a'], [inbox, 'b', 'h', 'a', 'c', 'd']],
  [['d', 'c'], [inbox, 'a', 'h', 'b', 'd', 'c']],
])('project order %j pins Inbox and preserves omitted groups in their original order', (ids, expected) => {
  const wanted = structuredClone(base);
  wanted.project.ids = expected;
  const next = replay(base, move(projectOrder, ids), wire({ ids }));
  validate(next);
  expect(next).toStrictEqual(wanted);
  expect(replay(next, move(projectOrder, ids), wire({ ids }))).toStrictEqual(next);
});

test('a single-ID MOV can arrive without entityIds; no Inbox is synthesized', () => {
  const s = snapshot.parse({
    task: group(), tag: group({ id: 'g', title: 'G' }),
    project: group({ id: 'c', title: 'C', isArchived: true }, { id: 'a', title: 'A' }),
  });
  const sort = (type: string, key: string) =>
    replay(s, { ...move(type, [key]), entityIds: undefined }, wire({ ids: [key] }));
  expect(sort(projectOrder, 'a').project.ids).toEqual(['a', 'c']);
  expect(sort(tagOrder, 'g')).toStrictEqual(s);
  expect(() => sort(projectOrder, inbox)).toThrow('REFERENCE');
});

test('tag order includes virtual and system tags, without changing tasks or the menu', () => {
  const wanted = structuredClone(base);
  wanted.tag.ids = tags;
  const next = replay(base, move(tagOrder, tags), wire({ ids: tags }));
  validate(next);
  expect(next).toStrictEqual(wanted);
  expect(base.tag.ids).toEqual(['TODAY', 'g', 'EM_URGENT']);
});

test.each([
  [projectCfg, 'project', 'a', 'projectId'],
  [tagCfg, 'tag', 'g', 'tagId'],
  [tagCfg, 'tag', 'TODAY', 'tagId'],
] as const)('%s merges only the selected export fields of %s %s', (type, slice, key, field) => {
  const data = { groupBy: 'WORKLOG', cols: ['EMPTY', 'TITLES_INCLUDING_SUB', 'TAGS', 'TAGS'], roundEndTimeTo: null };
  const payload = wire({ [field]: key, sectionKey, data });
  const wanted = structuredClone(base);
  wanted[slice].entities[key].advancedCfg = {
    ...advancedCfg, worklogExportSettings: { ...advancedCfg.worklogExportSettings, ...data },
  };
  const op = edit(type, key);
  const next = replay(base, op, payload);
  validate(next);
  expect(next).toStrictEqual(wanted);
  expect(replay(next, { ...op, entityIds: undefined }, payload)).toStrictEqual(next);
  expect(base[slice].entities[key].advancedCfg).toStrictEqual(advancedCfg);
});

test('complete export settings can initialize a project, but the tag reducer needs advancedCfg', () => {
  const data = { ...settings, cols: [], groupBy: 'PARENT', roundWorkTimeTo: 'QUARTER', roundStartTimeTo: 'HOUR' };
  const op = edit(projectCfg, inbox);
  const next = replay(base, op, wire({ projectId: inbox, sectionKey, data }));
  expect(next.project.entities[inbox].advancedCfg).toStrictEqual({ worklogExportSettings: data });
  expect(() => replay(base, op, wire({ projectId: inbox, sectionKey, data: { groupBy: 'TASK' } }))).toThrow('DELTA');
  const tagId = 'EM_URGENT';
  expect(() => replay(base, edit(tagCfg, tagId), wire({ tagId, sectionKey, data }))).toThrow('SNAPSHOT');
});

test('each action requires a matching operation, ordered target list and strict wire envelope', () => {
  expect(new Set(contextOrderTypes)).toEqual(new Set([projectOrder, tagOrder, projectCfg, tagCfg]));
  for (const [op, action] of [
    [move(projectOrder, ['b', 'a']), { ids: ['b', 'a'] }],
    [move(tagOrder, tags), { ids: tags }],
    [edit(projectCfg, 'a'), { projectId: 'a', sectionKey, data: settings }],
    [edit(tagCfg, 'g'), { tagId: 'g', sectionKey, data: settings }],
  ] as const) {
    const payload = wire(action);
    for (const change of [
      { actionType: 'constructor' }, { actionType: '[MenuTree] Update Tag Tree' },
      { entityType: op.entityType === 'TAG' ? 'PROJECT' : 'TAG' },
      { opType: op.opType === 'MOV' ? 'UPD' : 'MOV' },
    ]) expect(() => replay(base, { ...op, ...change }, payload)).toThrow('UNSUPPORTED');
    for (const change of [
      { entityId: undefined }, { entityId: 'other' }, { entityIds: [] }, { entityIds: ['other'] },
      { entityIds: [...op.entityIds, op.entityId] },
      ...(op.opType === 'MOV' ? [{ entityIds: undefined }, { entityIds: op.entityIds.toReversed() }] : []),
    ]) expect(() => replay(base, { ...op, ...change }, payload)).toThrow('REFERENCE');
    for (const bad of [
      action, { actionPayload: action }, { ...payload, entityChanges: [{}] }, { ...payload, extra: true },
      wire({ ...action, meta: {} }), wire({ ...action, type: op.actionType }),
    ]) expect(() => replay(base, op, bad)).toThrow('DELTA');
  }
});

test('MOV rejects invalid IDs, same-length substitutions, mixed subsets and duplicate reinsertion', () => {
  for (const type of [projectOrder, tagOrder]) {
    for (const ids of [[], ['a', 'a'], [' '], ['constructor'], ['prototype'], ['__proto__'],
      ['null'], ['undefined'], ['x'.repeat(256)], Array.from({ length: 1001 }, (_, i) => String(i))])
      expect(() => replay(base, move(type, ids), wire({ ids }))).toThrow('DELTA');
  }
  for (const ids of [['a'], ['a', 'c'], ['h', 'a'], ['c', 'h', 'a'], ['a', inbox, 'b'], ['a', 'b', 'c', 'd', 'x']])
    expect(() => replay(base, move(projectOrder, ids), wire({ ids }))).toThrow('REFERENCE');
  for (const ids of [['g', 'EM_URGENT'], ['g', 'TODAY', 'x']])
    expect(() => replay(base, move(tagOrder, ids), wire({ ids }))).toThrow('REFERENCE');
  const s = structuredClone(base);
  const ids = ['b', 'a'];
  s.project.entities.c.isHiddenFromMenu = true;
  expect(() => replay(s, move(projectOrder, ids), wire({ ids }))).toThrow('REFERENCE');
  s.project.entities.c.isArchived = 'false';
  expect(() => replay(s, move(projectOrder, ids), wire({ ids }))).toThrow('SNAPSHOT');
});

test('UPD rejects unknown sections, malformed settings and unverified fields on both contexts', () => {
  for (const [type, field, key] of [[tagCfg, 'tagId', 'g'], [projectCfg, 'projectId', 'a']]) {
    const op = edit(type, key);
    const action = { [field]: key, sectionKey, data: settings };
    for (const data of [
      {}, [], null, { groupBy: 'WEEK' }, { groupBy: undefined }, { separateTasksBy: 1 },
      { roundStartTimeTo: 'DAY' }, { roundWorkTimeTo: 5 }, { roundEndTimeTo: false },
      { cols: 'DATE' }, { cols: ['DATE', 'bad'] }, { ...settings, legacy: 1 },
    ]) expect(() => replay(base, op, wire({ ...action, data }))).toThrow('DELTA');
    for (const bad of [
      { ...action, sectionKey: 'theme' }, { ...action, sectionKey: '__proto__' },
      { ...action, [field]: 'constructor' }, { projectId: 'a', tagId: 'g', sectionKey, data: settings },
    ]) expect(() => replay(base, op, wire(bad))).toThrow('DELTA');
    expect(() => replay(base, edit(type, 'missing'), wire({ ...action, [field]: 'missing' }))).toThrow('REFERENCE');
  }
});

test('rejects inconsistent indexes, task references and non-object config before reduction', () => {
  const op = edit(tagCfg, 'g');
  const payload = wire({ tagId: 'g', sectionKey, data: settings });
  for (const ids of [['g'], ['g', 'TODAY', 'g'], ['g', 'TODAY', 'x']])
    expect(() => replay({ ...base, tag: { ...base.tag, ids } }, op, payload)).toThrow('REFERENCE');
  const s = structuredClone(base);
  s.tag.entities.g.taskIds = [];
  expect(() => replay(s, move(tagOrder, tags), wire({ ids: tags }))).toThrow('REFERENCE');
  s.tag.entities.g.taskIds = ['t'];
  for (const bad of [null, [], 'bad', { worklogExportSettings: [] }]) {
    s.tag.entities.g.advancedCfg = bad;
    expect(() => replay(s, op, payload)).toThrow('SNAPSHOT');
  }
});

test('full postcondition rejects a dropped change, unrelated drift and reducer errors', () => {
  const original = pinned.reduce;
  const spy = vi.spyOn(pinned, 'reduce');
  try {
    const run = () => replay(base, move(tagOrder, tags), wire({ ids: tags }));
    spy.mockImplementationOnce((root) => root);
    expect(run).toThrow('REDUCER');
    spy.mockImplementationOnce((root, action) => ({ ...original(root, action), menuTree: {} }));
    expect(run).toThrow('REDUCER');
    spy.mockImplementationOnce(() => { throw Error('private details'); });
    expect(run).toThrow(/^REDUCER$/);
  } finally {
    spy.mockRestore();
  }
});
