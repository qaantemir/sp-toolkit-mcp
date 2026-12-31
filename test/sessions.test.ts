import { expect,test } from 'vitest';
import { commands } from '../src/commands';
import { apply, snapshot } from '../src/state';
import { sessions } from '../src/sessions';
import { fixture } from './examples';

const date = '2026-03-01';
test('work context patches preserve omitted fields, snapshots replace them and deletes need confirmed dates',()=>{
  const initial = snapshot.parse(fixture());
  const project = commands.create_project.prepare(initial,{title:'Session',expectedSeq:1});
  const id = project.entityId;
  const base = apply(initial,project,project.payload);
  const edit = (values:object) => commands.update_work_session.prepare(base,{
    id,contextType:'PROJECT',date,expectedSeq:2,...values,
  });
  const op = edit({startAt:10,endAt:20,breakCount:1,breakMs:5});
  const first = apply(base,op,op.payload);
  const patch = edit({breakMs:4});
  const result = apply(first,patch,patch.payload);
  expect(sessions(result,'PROJECT',id,date,date)).toEqual([
    {tier:'active',date,startAt:10,endAt:20,breakCount:1,breakMs:4},
  ]);
  expect(result.task).toEqual(initial.task);
  const sync = {...op,actionType:'[TimeTracking] Sync sessions'};
  const synced = apply(result,sync,{actionPayload:{contextType:'PROJECT',contextId:id,date,data:{s:8,e:9}},entityChanges:[]});
  const actionPayload={contextType:'PROJECT',contextId:id,date,data:{s:8,e:9}};
  const change={entityType:'TIME_TRACKING',entityId:`PROJECT:${id}:${date}`,opType:'UPD',changes:actionPayload};
  expect(apply(result,sync,{actionPayload,entityChanges:[change]})).toEqual(synced);
  expect(()=>apply(result,sync,{actionPayload,entityChanges:[{...change,entityId:'other'}]})).toThrow('DELTA');
  expect(()=>apply(result,sync,{actionPayload,entityChanges:[{...change,changes:{...actionPayload,data:{s:9}}}]})).toThrow('DELTA');
  expect(apply(base,op,{...op.payload,entityChanges:[]})).toEqual(first);
  expect(synced.timeTracking).toEqual({project:{[id]:{[date]:{s:8,e:9}}},tag:{}});
  const remove = (sessionDates?:string[]) => commands.delete_project.prepare(synced,{id,expectedSeq:3,title:'Session',sessionDates});
  expect(()=>remove()).toThrow('FORBIDDEN');
  expect(()=>remove(['2026-03-02'])).toThrow('FORBIDDEN');
  const del = remove([date]);
  expect(apply(synced,del,del.payload).timeTracking).toEqual(initial.timeTracking);
  expect(()=>edit({startAt:10,endAt:9})).toThrow('RANGE');
  expect(()=>apply(base,{...op,entityId:'another'},op.payload)).toThrow('REFERENCE');
  expect(()=>apply(base,sync,op.payload)).toThrow('REFERENCE');
  expect(()=>apply(base,op,{...op.payload,entityChanges:[{}]})).toThrow('DELTA');
});

test('deadline time and reminder cannot be mixed with a day and can be removed together',()=>{
  const s = snapshot.parse(fixture());
  s.tag.ids.push('TODAY');
  s.tag.entities.TODAY = {id:'TODAY',title:'Today',taskIds:[]};
  const input = {id:'t',expectedSeq:1,deadlineWithTime:4070908800000,deadlineRemindAt:4070908700000};
  expect(()=>commands.set_deadline.prepare(s,{...input,deadlineDay:date})).toThrow('INVALID_PARAMS');
  expect(()=>commands.set_deadline.prepare(s,{...input,deadlineRemindAt:input.deadlineWithTime+1})).toThrow('INVALID_PARAMS');
  const op = commands.set_deadline.prepare(s,input);
  const next = apply(s,op,op.payload);
  expect(next.task.entities.t.deadlineRemindAt).toBe(input.deadlineRemindAt);
  const remove = commands.remove_deadline.prepare(next,{id:'t',expectedSeq:2});
  expect(apply(next,remove,remove.payload).task.entities.t.deadlineRemindAt).toBeUndefined();
});
