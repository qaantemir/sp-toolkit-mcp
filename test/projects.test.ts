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

test('project status preserves main, children, backlog, notes, time and both archives', () => {
  const s = structuredClone(created);
  const inbox = s.project.entities.INBOX_PROJECT;
  Object.assign(s.project.entities[id], { taskIds: ['t'], backlogTaskIds: ['b'], noteIds: ['n'], isEnableBacklog: true });
  Object.assign(inbox, { taskIds: [], backlogTaskIds: [], noteIds: [] });
  s.note!.entities.n.projectId = id;
  const { t, b } = s.task.entities;
  t.projectId = b.projectId = id;
  s.task.ids.push('child');
  s.task.entities.child = { ...structuredClone(t), id: 'child', parentId: 't', tagIds: [], dueDay: undefined };
  t.subTaskIds = ['child'];
  s.section = { ids: ['focus'], entities: {
    focus: { id: 'focus', contextId: id, contextType: 'PROJECT', title: 'Focus', taskIds: ['t'] },
  } };
  s.taskRepeatCfg!.entities.r.projectId = id;
  t.repeatCfgId = 'r';
  t.deadlineWithTime = 4070908800000;
  t.deadlineRemindAt = 4070908200000;
  s.timeTracking = { project: { [id]: { '2026-03-01': { s: 1000, e: 2250, b: 0, bt: 0 } } }, tag: {} };
  s.archiveYoung!.task.entities.a.projectId = id;
  s.archiveOld!.task.ids.push('old');
  s.archiveOld!.task.entities.old = { ...s.archiveYoung!.task.entities.a, id: 'old' };
  validate(s);
  const before = structuredClone(s);
  const archived = replay(s, archiveProject(s, id));
  const expected = structuredClone(before);
  expected.project.entities[id].isArchived = true;
  expect(archived).toEqual(expected);
  expect(replay(archived, unarchiveProject(archived, id))).toEqual(before);
  expect(() => deleteProject(s, id, 'Fresh')).toThrow('FORBIDDEN');
  expect(() => deleteProject(s, id, 'Fresh', ['2026-03-01'])).toThrow('UNSUPPORTED');
  for (const k of ['t', 'b', 'child']) {
    expect(() => completeProject(s, id, 123)).toThrow('UNSUPPORTED');
    s.task.entities[k].isDone = true;
  }
  const completed = structuredClone(s);
  const done = replay(s, completeProject(s, id, 123));
  const expectedDone = structuredClone(completed);
  Object.assign(expectedDone.project.entities[id], { isDone: true, isArchived: true, doneOn: 123 });
  expect(done).toEqual(expectedDone);
  expect(replay(done, reopenProject(done, id))).toEqual(completed);
});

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
