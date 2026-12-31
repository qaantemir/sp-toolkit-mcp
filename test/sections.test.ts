import { expect, test } from 'vitest';
import type { Change } from '../src/commands';
import {
  addTaskToSection,
  applySection,
  createSection,
  deleteSection,
  listSections,
  removeTaskFromSection,
  reorderSections,
  sectionTypes,
  updateSection,
  validateSections,
} from '../src/sections';
import { apply, snapshot, validate, type State } from '../src/state';
import { group } from './examples';

const row = (id: string, contextId = 'p', taskIds: string[] = []) => ({
  id,
  contextId,
  contextType: 'PROJECT',
  title: id,
  taskIds,
});
const today = { ...row('day', 'TODAY', ['a']), contextType: 'TAG' };
const task = (id: string, projectId = 'p') => ({
  id,
  projectId,
  title: id,
  tagIds: [],
  subTaskIds: [] as string[],
  isDone: false,
});
const base = snapshot.parse({
  project: group(
    { id: 'p', title: 'P', taskIds: ['b', 'c', 'a'], backlogTaskIds: ['queue'] },
    { id: 'q', title: 'Q', taskIds: ['d'], backlogTaskIds: [] },
  ),
  task: group(task('a'), task('b'), task('c'), task('queue'), task('d', 'q')),
  tag: group({ id: 'TODAY', title: 'Today', taskIds: ['a'] }),
  section: group(row('one'), today, row('other', 'q'), row('two')),
});

function replay(s: State, op: Change) {
  expect(sectionTypes).toContain(op.actionType);
  expect(op.entityType).toBe('SECTION');
  const next = apply(s, op, op.payload);
  validate(next);
  return next;
}

test('create, edit, collapse and delete an empty project section with exact confirmation', () => {
  const op = createSection(base, 'p', 'Focus');
  const id = op.entityId;
  expect(op).toMatchObject({
    actionType: '[Section] Add Section',
    opType: 'CRT',
    entityIds: [id],
    payload: {
      actionPayload: { section: { ...row(id), title: 'Focus', isExpanded: true } },
      entityChanges: [],
    },
  });
  const created = replay(base, op);
  expect(() => replay(created, op)).toThrow('CONFLICT');
  const edit = updateSection(created, id, { title: 'Now', isExpanded: false });
  expect(edit).toMatchObject({
    actionType: '[Section] Update Section',
    opType: 'UPD',
    entityId: id,
  });
  const renamed = replay(created, edit);
  expect(listSections(renamed, 'p').at(-1)).toEqual({
    id,
    projectId: 'p',
    title: 'Now',
    isExpanded: false,
    taskIds: [],
  });
  expect(() => deleteSection(renamed, id, 'Focus')).toThrow('CONFLICT');
  const del = deleteSection(renamed, id, 'Now');
  expect(del).toMatchObject({
    actionType: '[Section] Delete Section',
    opType: 'DEL',
    payload: { actionPayload: { id } },
  });
  expect(replay(renamed, del)).toEqual(base);
  expect(listSections(created, 'p').at(-1)?.title).toBe('Focus');
});

test('complete order permutes project slots only; public rows are detached and allowlisted', () => {
  const first = { ...row('one'), secret: 'private' };
  const s = { ...base, section: group(first, today, row('other', 'q'), row('two')) };
  const op = reorderSections(s, 'two', ['two', 'one']);
  expect(op).toMatchObject({
    actionType: '[Section] Update Section Order',
    opType: 'MOV',
    entityId: 'two',
    entityIds: ['two', 'one'],
    payload: { actionPayload: { contextId: 'p', ids: ['two', 'one'] } },
  });
  const next = replay(s, op);
  expect(next.section).toMatchObject({
    ids: ['two', 'day', 'other', 'one'],
    entities: { one: { secret: 'private' } },
  });
  const rows = listSections(next, 'p');
  expect(rows.map((r) => r.id)).toEqual(['two', 'one']);
  expect(rows[1]).toEqual({
    id: 'one',
    title: 'one',
    projectId: 'p',
    isExpanded: true,
    taskIds: [],
  });
  rows[1].taskIds.push('a');
  expect(listSections(next).map((r) => r.taskIds)).toEqual([[], [], []]);
  expect(() => listSections(next, 'absent')).toThrow('NOT_FOUND');
  for (const ids of [['two'], ['two', 'two'], ['one', 'two'], ['two', 'other'], ['two', 'day']])
    expect(() => reorderSections(s, 'two', ids)).toThrow();
  for (const entityIds of [undefined, ['two'], ['one', 'two']])
    expect(() => applySection(s, { ...op, entityIds }, op.payload)).toThrow('REFERENCE');
});

test('placement, in-section reorder and atomic transfer preserve Today and project order', () => {
  const add = addTaskToSection(base, 'one', 'a', null);
  expect(add).toMatchObject({
    actionType: '[Section] Add Task to Section',
    opType: 'MOV',
    entityId: 'one',
    entityIds: ['one'],
    payload: {
      actionPayload: { sectionId: 'one', taskId: 'a', sourceSectionId: null, afterTaskId: null },
    },
  });
  let s = replay(base, add);
  s = replay(s, addTaskToSection(s, 'one', 'b', 'a'));
  expect(listSections(s, 'p')[0].taskIds).toEqual(['a', 'b']);
  const move = addTaskToSection(s, 'one', 'a', 'b');
  expect(move.payload.actionPayload).toMatchObject({ sourceSectionId: 'one' });
  s = replay(s, move);
  expect(listSections(s, 'p')[0].taskIds).toEqual(['b', 'a']);
  const cross = addTaskToSection(s, 'one', 'a', null, 'two');
  expect(cross).toMatchObject({
    entityId: 'one',
    entityIds: ['one', 'two'],
    payload: {
      actionPayload: { sectionId: 'two', sourceSectionId: 'one', taskId: 'a', afterTaskId: null },
    },
  });
  for (const meta of [{ entityId: 'two' }, { entityIds: ['two', 'one'] }, { entityIds: undefined }])
    expect(() => applySection(s, { ...cross, ...meta }, cross.payload)).toThrow('REFERENCE');
  const result = replay(s, cross);
  expect(listSections(result, 'p').map((r) => r.taskIds)).toEqual([['b'], ['a']]);
  expect(result.section).toMatchObject({ entities: { day: today } });
  expect(result.project).toEqual(base.project);
  expect(() => applySection(result, add, add.payload)).toThrow('REFERENCE');
  expect(() => applySection(result, cross, cross.payload)).toThrow('REFERENCE');
});

test('removal repositions in the full project order; SP deletion only ungroups tasks', () => {
  let s = replay(base, addTaskToSection(base, 'one', 'a', null));
  s = replay(s, addTaskToSection(s, 'two', 'b', null));
  const op = removeTaskFromSection(s, 'one', 'a', null);
  expect(op).toMatchObject({
    actionType: '[Section] Remove Task from Section',
    opType: 'UPD',
    entityId: 'one',
    payload: {
      actionPayload: {
        sectionId: 'one',
        taskId: 'a',
        workContextId: 'p',
        workContextType: 'PROJECT',
        workContextAfterTaskId: null,
      },
    },
  });
  const next = replay(s, op);
  expect(next.project.entities.p.taskIds).toEqual(['a', 'b', 'c']);
  const result = replay(next, removeTaskFromSection(next, 'two', 'b', 'c'));
  expect(result.project.entities.p.taskIds).toEqual(['a', 'c', 'b']);
  expect(result.section).toEqual(base.section);
  expect(result.task).toEqual(base.task);
  expect(() => deleteSection(s, 'one', 'one')).toThrow('CONFLICT');
  const remote = replay(s, deleteSection(base, 'one', 'one'));
  expect(remote.task).toEqual(base.task);
  expect(remote.project).toEqual(base.project);
  expect(listSections(remote, 'p').map((r) => r.id)).toEqual(['two']);
  expect(() =>
    applySection(s, op, {
      ...op.payload,
      actionPayload: { ...op.payload.actionPayload, workContextId: 'q' },
    }),
  ).toThrow('REFERENCE');
});

test('project move cleans up the old section, preserving Today membership', () => {
  const s = replay(base, addTaskToSection(base, 'one', 'a', null));
  const next = apply(
    s,
    {
      actionType: '[Task Shared] moveToOtherProject',
      entityId: 'a',
      entityType: 'TASK',
      opType: 'UPD',
    },
    {
      actionPayload: { task: { ...s.task.entities.a, subTasks: [] }, targetProjectId: 'q' },
      entityChanges: [],
    },
  );
  validate(next);
  validateSections(next);
  expect(next.section).toEqual(base.section);
  expect(next.task.entities.a.projectId).toBe('q');
});

test('SP project duplication can create populated sections, without linking foreign or duplicate tasks', () => {
  const op = createSection(base, 'p', 'Copy');
  const incoming = (taskIds: string[]) => ({
    actionPayload: { section: { ...row(op.entityId, 'p', taskIds), title: 'Copy' } },
    entityChanges: [],
  });
  const next = applySection(base, op, incoming(['b', 'a', 'queue']));
  expect(listSections(next, 'p').at(-1)?.taskIds).toEqual(['b', 'a', 'queue']);
  expect(() => removeTaskFromSection(next, op.entityId, 'queue', null)).toThrow('REFERENCE');
  expect(() => applySection(base, op, incoming(['d']))).toThrow('REFERENCE');
  const assigned = replay(base, addTaskToSection(base, 'one', 'a', null));
  expect(() => applySection(assigned, op, incoming(['a']))).toThrow('REFERENCE');
});

test('reject stale membership, cross-project placement, hidden tasks, marker and unsafe anchors', () => {
  const s = replay(base, addTaskToSection(base, 'one', 'a', null));
  for (const taskId of ['d', 'queue', 'missing'])
    expect(() => addTaskToSection(s, 'one', taskId, null)).toThrow('REFERENCE');
  for (const anchor of ['a', 'b', 'd', 'missing'])
    expect(() => addTaskToSection(s, 'one', 'a', anchor)).toThrow('REFERENCE');
  expect(() => addTaskToSection(s, 'two', 'a', null)).toThrow('REFERENCE');
  expect(() => addTaskToSection(s, 'one', 'a', null, 'other')).toThrow('REFERENCE');
  expect(() => removeTaskFromSection(s, 'two', 'a', null)).toThrow('REFERENCE');
  expect(() => removeTaskFromSection(s, 'one', 'a', 'a')).toThrow('REFERENCE');
  const nested = replay(s, addTaskToSection(s, 'two', 'b', null));
  expect(() => removeTaskFromSection(nested, 'one', 'a', 'b')).toThrow('REFERENCE');
  const copy = structuredClone(s);
  copy.task.entities.b.title = ' SP-TEST-marker';
  expect(() => addTaskToSection(copy, 'two', 'b', null)).toThrow('FORBIDDEN');
  copy.task.entities.b.isDone = true;
  expect(() => addTaskToSection(copy, 'two', 'b', null)).toThrow('REFERENCE');
  copy.task.entities.b.isDone = false;
  copy.task.entities.b.parentId = 'a';
  expect(() => addTaskToSection(copy, 'two', 'b', null)).toThrow('REFERENCE');
  copy.project.entities.p.isArchived = true;
  expect(() => createSection(copy, 'p', 'New')).toThrow('REFERENCE');
});

test('reject malformed or ambiguous snapshots, invalid titles, unsupported contexts and payloads', () => {
  expect(() => listSections({ ...base, section: undefined })).toThrow('MISSING_SLICE');
  for (const section of [
    null,
    {},
    group(row('constructor')),
    group(row('one', 'missing')),
    group(row('one', 'p', ['d'])),
    group(row('one', 'p', ['a', 'a'])),
    group(row('one', 'p', ['a']), row('two', 'p', ['a'])),
    group({ ...today, contextId: 'g' }),
    { ids: [], entities: { one: row('one') } },
    { ids: ['one'], entities: { one: row('two') } },
  ])
    expect(() => validateSections({ ...base, section })).toThrow();
  for (const title of ['', ' ', ' padded', 'x'.repeat(201)]) {
    expect(() => createSection(base, 'p', title)).toThrow('INVALID_PARAMS');
    expect(() => updateSection(base, 'one', { title })).toThrow('INVALID_PARAMS');
  }
  expect(() => updateSection(base, 'one', {})).toThrow('INVALID_PARAMS');
  expect(() => updateSection(base, 'day', { isExpanded: false })).toThrow('REFERENCE');
  expect(() => createSection(base, 'missing', 'New')).toThrow('REFERENCE');
  const op = updateSection(base, 'one', { title: 'New' });
  for (const changes of [
    { taskIds: [] },
    { contextId: 'q' },
    { title: null },
    { title: 'New', id: 'two' },
  ])
    expect(() =>
      applySection(base, op, {
        actionPayload: { section: { id: 'one', changes } },
        entityChanges: [],
      }),
    ).toThrow('DELTA');
  expect(() => applySection(base, op, { ...op.payload, entityChanges: [{}] })).toThrow('DELTA');
  for (const meta of [
    { entityType: 'TASK' },
    { opType: 'MOV' },
    { actionType: '[Section] Delete Section' },
  ])
    expect(() => applySection(base, { ...op, ...meta }, op.payload)).toThrow('UNSUPPORTED');
  const remote = applySection(base, op, {
    actionPayload: { section: { id: 'one', changes: { title: '  ' + 'x'.repeat(202) } } },
    entityChanges: [],
  });
  expect(listSections(remote, 'p')[0].title).toBe('x'.repeat(200));
});
