import { expect, test } from 'vitest';
import { reduce } from '../vendor/reducers.js';
import { apply, snapshot, validate, type State } from '../src/state';
import { applyTag, createTag, deleteTag, reorderTags, setTaskTag, updateTag } from '../src/tags';
import { fixture } from './examples';

const initial = snapshot.parse({
  ...fixture(),
  menuTree: { projectTree: [], tagTree: [{ k: 't', id: 'g' }] },
});
const add = createTag(initial, 'New', 'fresh', 123, { icon: null, color: null });
const state = apply(initial, add, add.payload);

test('create, rename, reorder and delete maintain tag menu membership', () => {
  expect(state.tag.entities.fresh).toMatchObject({ title: 'New', created: 123, taskIds: [] });
  const rename = updateTag(state, 'fresh', 'Renamed');
  const renamed = apply(state, rename, rename.payload);
  const order = reorderTags(renamed, ['fresh', 'g']);
  const sorted = apply(renamed, order, order.payload);
  expect(sorted.menuTree).toMatchObject({
    tagTree: [
      { k: 't', id: 'fresh' },
      { k: 't', id: 'g' },
    ],
  });
  const del = deleteTag(sorted, 'fresh', 'Renamed');
  const next = applyTag(sorted, del, del.payload);
  validate(next);
  expect(next.tag).toEqual(initial.tag);
  expect(next.menuTree).toEqual(initial.menuTree);
  expect(next.task).toEqual(initial.task);
});

test('assignment and removal preserve unrelated membership in the pinned reducer', () => {
  function toggle(s: State, assigned: boolean) {
    const op = setTaskTag(s, 't', 'fresh', assigned);
    const next = reduce(
      { ...s, tasks: s.task, projects: s.project },
      { type: op.actionType, ...op.payload.actionPayload },
    );
    const result = { ...s, task: next.tasks, tag: next.tag };
    validate(result);
    return result;
  }
  const linked = toggle(state, true);
  expect(linked.task.entities.t.tagIds).toEqual(['g', 'fresh']);
  expect(linked.tag.entities.fresh.taskIds).toEqual(['t']);
  expect(() => toggle(linked, true)).toThrow('CONFLICT');
  expect(() => deleteTag(linked, 'fresh', 'New')).toThrow('UNSUPPORTED');
  const removed = toggle(linked, false);
  expect(removed.task.entities.t.tagIds).toEqual(['g']);
  expect(removed.tag.entities.fresh.taskIds).toEqual([]);
  expect(() => toggle(removed, false)).toThrow('CONFLICT');
});

test('refuse forged deletes and indirect destructive cascades', () => {
  const del = deleteTag(state, 'fresh', 'New');
  expect(() => applyTag(state, { ...del, entityIds: ['g'] }, del.payload)).toThrow('REFERENCE');
  expect(() => applyTag(state, del, { ...del.payload, actionPayload: { id: 'fresh' } })).toThrow(
    'DELTA',
  );
  expect(() => deleteTag(state, 'fresh', 'Old')).toThrow('CONFLICT');
  const archived = structuredClone(state);
  archived.archiveYoung!.task.entities.a.tagIds.push('fresh');
  for (const unsafe of [
    archived,
    { ...state, timeTracking: { tag: { fresh: {} } } },
    { ...state, issueProvider: { entities: { p: { defaultTagIds: ['fresh'] } } } },
  ]) {
    expect(() => applyTag(unsafe, del, del.payload)).toThrow('UNSUPPORTED');
  }
});

test('reject duplicate names, reserved tags, partial orders and folders', () => {
  expect(() => createTag(state, 'new', 'other', 123, {})).toThrow('CONFLICT');
  expect(() => updateTag(state, 'TODAY', 'Other')).toThrow('UNSUPPORTED');
  expect(() => setTaskTag(state, 't', 'missing', true)).toThrow('REFERENCE');
  expect(() => reorderTags(state, ['fresh', 'fresh'])).toThrow('REFERENCE');
  expect(() => reorderTags(state, ['fresh'])).toThrow('REFERENCE');
  expect(() =>
    reorderTags({ ...state, menuTree: { tagTree: [{ k: 'f', id: 'g' }] } }, ['g']),
  ).toThrow('UNSUPPORTED');
});

test('bulk DEL removes only isolated tags, preserving nested folders, order and unrelated rows',()=>{
  const extra=createTag(state,'Extra','other',456,{});
  const before=apply(state,extra,extra.payload);
  const folder={k:'f',id:'folder',name:'Group',children:[{k:'t',id:'fresh'},{k:'t',id:'g'}]};
  before.menuTree={projectTree:[],tagTree:[folder,{k:'t',id:'other'}]};
  const ids=['other','fresh'];
  const op={actionType:'[Tag] Delete multiple Tags',opType:'DEL',entityType:'TAG',entityId:'other',entityIds:ids};
  const body={actionPayload:{ids},entityChanges:[]};
  expect(apply(before,op,body)).toEqual({...initial,menuTree:{projectTree:[],tagTree:[
    {...folder,children:[{k:'t',id:'g'}]},
  ]}});
  expect(() => apply(before,{...op,entityIds:undefined},body)).toThrow('REFERENCE');
  expect(() => apply(before,op,{...body,actionPayload:{ids,tagDeleteWins:true}})).toThrow('DELTA');
  for (const second of ['g','other','TODAY','missing']) {
    const list=['other',second];
    expect(()=>apply(before,{...op,entityIds:list},{...body,actionPayload:{ids:list}})).toThrow();
  }
  expect(before.tag.ids).toEqual(['g','fresh','other']);
});
