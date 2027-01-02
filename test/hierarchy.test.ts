import { expect, test } from 'vitest';
import { apply, snapshot, validate } from '../src/state';
import {
  applyHierarchy,
  convertToMainTask,
  convertToSubTask,
  createSubtask,
} from '../src/hierarchy';
import { fixture, group } from './examples';
import { commands } from '../src/commands';

const task = {
  projectId: 'INBOX_PROJECT',
  timeSpent: 0,
  timeSpentOnDay: {},
  timeEstimate: 0,
  subTaskIds: [],
  tagIds: [],
  isDone: false,
};
function initial() {
  const f = fixture();
  f.project.entities.INBOX_PROJECT.taskIds = ['child', 'parent'];
  f.project.entities.INBOX_PROJECT.backlogTaskIds = [];
  return snapshot.parse({
    ...f,
    planner: { days: {} },
    tag: group(),
    task: group(
      { ...task, id: 'child', title: 'Synthetic child' },
      { ...task, id: 'parent', title: 'Synthetic parent' },
    ),
  });
}

test('nesting keeps regular tags and rolls the estimate into the parent', () => {
  const s = initial();
  s.tag = group({id:'tag',title:'Keep',taskIds:['child']});
  Object.assign(s.task.entities.child,{tagIds:['tag'],timeEstimate:60000});
  const op = convertToSubTask(s,'child','parent');
  const next = apply(s,op,op.payload);
  expect(next.task.entities.parent.timeEstimate).toBe(60000);
  expect(next.task.entities.child).toMatchObject({parentId:'parent',tagIds:['tag'],timeEstimate:60000});
  expect(next.tag.entities.tag.taskIds).toEqual(['child']);
});

test('create a first subtask using existing add replay', () => {
  const s = initial();
  const op = createSubtask(s, 'parent', 'New', 'new', 100);
  const next = apply(s, op, op.payload);
  validate(next);
  expect(next.task.entities.parent.subTaskIds).toEqual(['new']);
  expect(next.task.entities.new).toMatchObject({ parentId: 'parent', timeSpent: 0 });
  expect(next.project).toEqual(s.project);
  expect(() => createSubtask(next, 'new', 'Nested')).toThrow('HIERARCHY');
  expect(() => createSubtask(s, 'parent', 'Duplicate', 'child')).toThrow('CONFLICT');
  expect(() => createSubtask(s, 'parent', ' ')).toThrow('INVALID_PARAMS');
});

test('subtask visibility persists and clearing uses the upstream out-of-band field',()=>{
  let s=initial();
  const prepare=(mode:string)=>commands.set_subtask_visibility.prepare(s,{expectedSeq:1,id:'parent',mode});
  expect(()=>prepare('hide-all')).toThrow('HIERARCHY');
  const add=convertToSubTask(s,'child','parent');
  s=apply(s,add,add.payload);
  for (const [mode,expected] of [['hide-all',2],['hide-done',1],['show',undefined]] as const) {
    const op=prepare(mode);
    s=apply(s,op,JSON.parse(JSON.stringify(op.payload)));
    expect(s.task.entities.parent._hideSubTasksMode).toBe(expected);
    expect(s.task.entities.parent.subTaskIds).toEqual(['child']);
    expect(()=>prepare(mode)).toThrow('CONFLICT');
  }
});

test('convert a standalone task and promote it back through pinned reducers', () => {
  const s = initial();
  const op = convertToSubTask(s, 'child', 'parent');
  const nested = applyHierarchy(s, op, op.payload);
  expect(nested.task.entities.child.parentId).toBe('parent');
  expect(nested.task.entities.parent.subTaskIds).toEqual(['child']);
  expect(nested.project.entities.INBOX_PROJECT.taskIds).toEqual(['parent']);
  const back = convertToMainTask(nested, 'child', 123);
  const restored = applyHierarchy(nested, back, JSON.parse(JSON.stringify(back.payload)));
  expect(restored.project).toEqual(s.project);
  expect(restored.task.entities.child.parentId).toBeUndefined();
  expect(restored.task.entities.child.modified).toBe(123);
  expect(restored.task.entities.parent.subTaskIds).toEqual([]);
  expect(() => applyHierarchy(nested, op, op.payload)).toThrow('HIERARCHY');
  expect(() => applyHierarchy(s, back, back.payload)).toThrow('REFERENCE');
});

test('reject unsafe moves, mismatched metadata and unsupported payloads', () => {
  const s = initial();
  const op = convertToSubTask(s, 'child', 'parent');
  expect(() => convertToSubTask(s, 'child', 'child')).toThrow('HIERARCHY');
  expect(() => convertToMainTask(s, 'child')).toThrow('HIERARCHY');
  expect(() => applyHierarchy(s, { ...op, entityId: 'parent' }, op.payload)).toThrow('REFERENCE');
  expect(() => applyHierarchy(s, op, { ...op.payload, entityChanges: [{}] })).toThrow('DELTA');
  s.task.entities.parent.timeEstimate = 100;
  expect(() => applyHierarchy(s, op, op.payload)).toThrow('UNSUPPORTED');
  expect(() => createSubtask(s, 'parent', 'New')).toThrow('UNSUPPORTED');
  s.task.entities.parent.timeEstimate = 0;
  s.task.entities.child.timeSpent = 1;
  expect(() => convertToSubTask(s, 'child', 'parent')).toThrow('UNSUPPORTED');
});

test('moving an ordered tree keeps children, text, tags and time; cascade requires exact consent', () => {
  let state = initial();
  state.task.entities.parent.attachments = [];
  state.project.ids.push('p');
  state.project.entities.p = { id:'p', title:'Destination', taskIds:[], backlogTaskIds:[] };
  const run = (name:keyof typeof commands, input:object) => {
    const op = commands[name].prepare(state,{...input,expectedSeq:1});
    state = apply(state,op,op.payload);
    validate(state);
    return op.entityId;
  };
  const parentId = 'parent';
  const a = run('create_subtask',{parentId,title:'A'});
  const b = run('create_subtask',{parentId,title:'B'});
  run('update_task',{id:a,notes:'kept'});
  run('update_task',{id:parentId,notes:'parent'});
  expect(state.task.entities.parent.notes).toBe('parent');
  expect(() => run('update_task',{id:parentId,timeEstimate:1})).toThrow('UNSUPPORTED');
  run('update_task',{id:parentId,notes:''});
  run('add_time_spent',{id:b,date:'2026-03-01',duration:60000});
  const tagId = run('create_tag',{title:'tag'});
  run('add_tag_to_task',{id:a,tagId});
  expect(() => run('complete_task',{id:parentId})).toThrow('CONFLICT');
  expect(() => run('move_subtask',{id:a,parentId,afterTaskId:a})).toThrow('REFERENCE');
  run('move_subtask',{id:a,parentId,afterTaskId:b});
  run('move_task',{id:parentId,targetProjectId:'p'});
  expect(state.task.entities.parent).toMatchObject({subTaskIds:[b,a],timeSpent:60000});
  expect(state.task.entities[a]).toMatchObject({projectId:'p',notes:'kept',tagIds:[tagId]});
  expect(state.tag.entities[tagId].taskIds).toEqual([a]);
  expect(state.project.entities.p.taskIds).toEqual([parentId]);
  run('remove_tag_from_task',{id:a,tagId});
  run('update_task',{id:a,notes:''});
  const input = {id:parentId,title:'Synthetic parent'};
  const children = [{id:b,title:'B'},{id:a,title:'A'}];
  for (const list of [undefined,children.slice(1),[...children].reverse()]) {
    expect(() => run('delete_task',{...input,children:list})).toThrow('FORBIDDEN');
  }
  const op = commands.delete_task.prepare(state,{...input,children,expectedSeq:1});
  expect(op).toMatchObject({ actionType:'[Task Shared] deleteTasks', entityIds:[parentId,b,a] });
  expect(op.payload).toEqual({actionPayload:{taskIds:[parentId,b,a]},entityChanges:[]});
  const forged = {actionPayload:{taskIds:op.entityIds,tasks:[state.task.entities[parentId],
    {...state.task.entities[b]},state.task.entities[a]]},entityChanges:[]};
  forged.actionPayload.tasks[1].id = 'child';
  expect(() => apply(state,op,forged)).toThrow('REFERENCE');
  const truncated = [parentId,b];
  expect(() => apply(state,{...op,entityIds:truncated},op.payload)).toThrow('REFERENCE');
  expect(() => apply(state,{...op,entityIds:truncated},
    { actionPayload:{taskIds:truncated},entityChanges:[] })).toThrow('REFERENCE');
  const legacy = { ...op, actionType:'[Task Shared] deleteTask', entityIds:[parentId] };
  const task = { ...state.task.entities[parentId], subTasks:[state.task.entities[b], state.task.entities[a]] };
  expect(() => apply(state,legacy,{actionPayload:{task:{...task,subTasks:task.subTasks.toReversed()}},
    entityChanges:[]})).toThrow('REFERENCE');
  expect(apply(state,legacy,{actionPayload:{task},entityChanges:[]}).task.ids).toEqual(['child']);
  run('delete_task',{...input,children});
  expect(state.task.ids).toEqual(['child']);
  expect(state.project.entities.p.taskIds).toEqual([]);
});
