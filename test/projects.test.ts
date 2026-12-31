import { expect, test } from 'vitest';
import { apply, snapshot, validate, type State } from '../src/state';
import type { Change } from '../src/commands';
import {
  applyProject,
  createProject,
  updateProject,
  setProjectHidden,
  archiveProject,
  unarchiveProject,
  completeProject,
  reopenProject,
  deleteProject,
} from '../src/projects';
import { fixture } from './examples';

const id = 'fresh-project';
const initial = snapshot.parse({
  ...fixture(),
  menuTree: { projectTree: [{ k: 'p', id: 'existing' }], tagTree: [] },
});
function replay(s: State, op: Change) {
  const next = apply(s, op, op.payload);
  validate(next);
  return next;
}
const created = replay(initial, createProject(initial, 'Fresh', id));

test('rename and menu visibility preserve contents of a populated project',()=>{
  const s=structuredClone(created);
  const n=s.note!.entities.n;
  s.project.entities[n.projectId!].noteIds=[];
  n.projectId=id;
  s.project.entities[id].noteIds=['n'];
  const renamed=replay(s,updateProject(s,id,'Populated'));
  const hide=setProjectHidden(renamed,id,true);
  const hidden=replay(renamed,hide);
  expect(hidden.project.entities[id]).toMatchObject({title:'Populated',isHiddenFromMenu:true,isArchived:false,noteIds:['n']});
  expect(hidden.note).toEqual(s.note);
  expect(()=>replay(renamed,{...hide,entityId:'other'})).toThrow('REFERENCE');
  expect(()=>setProjectHidden(hidden,id,true)).toThrow('CONFLICT');
  expect(()=>setProjectHidden(s,'INBOX_PROJECT',true)).toThrow('UNSUPPORTED');
  expect(replay(hidden,setProjectHidden(hidden,id,false))).toEqual(renamed);
  expect(()=>deleteProject(renamed,id,'Populated')).toThrow('UNSUPPORTED');
});

test('project lifecycle distinguishes archived and completed', () => {
  const renamed = replay(created, updateProject(created, id, 'New'));
  const archived = replay(renamed, archiveProject(renamed, id));
  expect(archived.project.entities[id]).toMatchObject({
    title: 'New',
    isArchived: true,
    isDone: false,
  });
  expect(() => archiveProject(archived, id)).toThrow('CONFLICT');
  expect(() => reopenProject(archived, id)).toThrow('CONFLICT');
  const active = replay(archived, unarchiveProject(archived, id));
  const done = replay(active, completeProject(active, id, 123));
  expect(done.project.entities[id]).toMatchObject({ isArchived: true, isDone: true, doneOn: 123 });
  expect(() => unarchiveProject(done, id)).toThrow('CONFLICT');
  expect(() => completeProject(done, id, 123)).toThrow('CONFLICT');
  expect(replay(done, reopenProject(done, id))).toEqual(renamed);
});

test('isolated deletion preserves unrelated state and removes menu entry', () => {
  const s = {
    ...created,
    menuTree: {
      projectTree: [
        { k: 'p', id: 'existing' },
        { k: 'p', id },
      ],
      tagTree: [],
    },
  };
  const op = deleteProject(s, id, 'Fresh');
  const next = applyProject(s, op, op.payload);
  validate(next);
  expect(next).toEqual(initial);
  expect(() => applyProject(s, { ...op, entityId: 'other' }, op.payload)).toThrow('REFERENCE');
  expect(() => applyProject(s, { ...op, opType: 'UPD' }, op.payload)).toThrow('UNSUPPORTED');
  for (const patch of [
    { allTaskIds: ['t'] },
    { noteIds: ['n'] },
    { projectDeleteWins: false },
    { extra: true },
  ]) {
    expect(() =>
      applyProject(s, op, {
        ...op.payload,
        actionPayload: { ...op.payload.actionPayload, ...patch },
      }),
    ).toThrow('DELTA');
  }
});

test('refuses collisions, stale confirmations, linked projects and ambiguous references', () => {
  expect(() => createProject(created, 'Other', id)).toThrow('CONFLICT');
  expect(() => createProject(created, 'Other', 'INBOX_PROJECT')).toThrow('UNSUPPORTED');
  expect(() => updateProject(created, id, 'inbox')).toThrow('CONFLICT');
  expect(() => updateProject(created, id, ' ')).toThrow('INVALID_PARAMS');
  expect(() => completeProject(created, id, -1)).toThrow('INVALID_PARAMS');
  expect(() => archiveProject(created, initial.project.ids[0])).toThrow('UNSUPPORTED');
  expect(() => deleteProject(created, id, 'Old')).toThrow('CONFLICT');
  const op = deleteProject(created, id, 'Fresh');
  for (const extra of [
    { timeTracking: { project: { [id]: {} } } },
    { archiveOld: { task: { projectId: id } } },
    { globalConfig: { misc: { defaultProjectId: id } } },
  ]) {
    const linked = { ...created, ...extra } as State;
    expect(() => deleteProject(linked, id, 'Fresh')).toThrow('UNSUPPORTED');
    expect(() => applyProject(linked, op, op.payload)).toThrow('UNSUPPORTED');
  }
});
