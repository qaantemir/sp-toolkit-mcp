import { expect, test } from 'vitest';
import { apply, snapshot, validate } from '../src/state';
import {
  applyRecurrence,
  createRecurrence,
  dueAfterWait,
  skipOccurrence,
  updateRecurrence,
  pauseRecurrence,
  resumeRecurrence,
  deleteRecurrence,
  occurrence,
} from '../src/recurrence';
import { fixture } from './examples';
import { queries } from '../src/queries';
import { commands } from '../src/commands';

test('a project copy keeps the cursor and links a main task by its original creation day exactly once', () => {
  const s = snapshot.parse(fixture());
  const created = new Date('2026-03-01T12:00:00').getTime();
  const cfg = {id:'copy',projectId:'INBOX_PROJECT',tagIds:['g'],title:'Copied',isPaused:true,
    repeatEvery:2,repeatCycle:'DAILY',lastTaskCreationDay:'2026-03-03',lastTaskCreation:created+172800000};
  const op = {actionType:'[TaskRepeatCfg] Upsert TaskRepeatCfg',entityType:'TASK_REPEAT_CFG',
    opType:'CRT',entityId:cfg.id};
  const body = (taskRepeatCfg:object) => ({actionPayload:{taskRepeatCfg},entityChanges:[]});
  const next = apply(s,op,body(cfg));
  expect(next.taskRepeatCfg!.entities.copy).toEqual(cfg);
  expect(next.task).toBe(s.task);
  expect(() => apply(next,op,body(cfg))).toThrow('REFERENCE');
  expect(() => apply(s,{...op,opType:'UPD'},body(cfg))).toThrow('REFERENCE');
  expect(() => apply(s,op,body({...cfg,tagIds:['missing']}))).toThrow('REFERENCE');
  expect(() => apply(s,op,body({...cfg,lastTaskCreationDay:'bad'}))).toThrow('DELTA');
  const link = (state:typeof s,id:string,repeatCfgId='copy') => apply(state,{
    actionType:'[Task Shared] updateTask',entityType:'TASK',opType:'UPD',entityId:id,
  },{actionPayload:{task:{id,changes:{repeatCfgId,created}}},entityChanges:[]});
  const linked = link(next,'t');
  validate(linked);
  expect(linked.task.entities.t).toMatchObject({repeatCfgId:'copy',created});
  expect(linked.taskRepeatCfg).toEqual(next.taskRepeatCfg);
  expect(() => link(next,'t','missing')).toThrow('REFERENCE');
  expect(() => link(linked,'t')).toThrow('REFERENCE');
  expect(() => link(linked,'b')).toThrow('CONFLICT');
  const archived=structuredClone(next);
  Object.assign(archived.archiveYoung!.task.entities.a,{repeatCfgId:'copy',created});
  expect(() => link(archived,'t')).toThrow('CONFLICT');
});

test('resume a timed repeat after each prefix including its ordered section and child templates',()=>{
  let state=snapshot.parse(fixture());
  state.tag.ids.push('TODAY');
  state.tag.entities.TODAY={id:'TODAY',title:'Today',taskIds:[]};
  state.task.entities.t.created=new Date('2026-03-01T12:00:00').getTime();
  state.globalConfig!.misc!.startOfNextDayTime='04:00';
  state.section={ids:['s'],entities:{s:{id:'s',title:'Focus',contextType:'PROJECT',contextId:'INBOX_PROJECT',taskIds:['t']}}};
  const date='2026-03-08';
  const opts={startTime:'01:30',remindAt:'m15' as const,deadlineOffsetDays:2,repeatUntilDay:date,
    subTaskTemplates:[{title:'First',timeEstimate:5000},{title:'Second',notes:'Check'}]};
  const input={id:'t',expectedSeq:1,repeatEvery:1,repeatCycle:'WEEKLY',...opts};
  expect(()=>commands.create_recurrence.prepare(state,{...input,remindAt:undefined})).toThrow('INVALID_PARAMS');
  expect(()=>commands.create_recurrence.prepare(state,{...input,repeatUntilDay:'2026-02-28'})).toThrow('INVALID_PARAMS');
  const rule=commands.create_recurrence.prepare(state,input);
  const id=rule.entityId;
  state=apply(state,rule,rule.payload);
  const resume=resumeRecurrence(state,id,'2026-02-28');
  state=apply(state,resume,resume.payload);
  const generate=()=>occurrence(state,id,date,'2026-03-01');
  const {changes,taskId}=generate();
  expect(changes.map(c=>c.entityType)).toEqual(['TASK','SECTION','TASK','TASK','TASK','TASK_REPEAT_CFG']);
  for (const [i,c] of changes.entries()) {
    state=apply(state,c,JSON.parse(JSON.stringify(c.payload)));
    validate(state);
    expect(generate().changes.map(op=>op.entityId)).toEqual(changes.slice(i+1).map(op=>op.entityId));
  }
  const dueWithTime=new Date('2026-03-09T01:30:00').getTime();
  expect(state.task.entities[taskId]).toMatchObject({
    dueWithTime,remindAt:dueWithTime-900000,deadlineDay:'2026-03-10',timeEstimate:5000,
    subTaskIds:[taskId+'_sub_0',taskId+'_sub_1'],
  });
  expect(state.section).toMatchObject({entities:{s:{taskIds:[taskId,'t']}}});
  expect(state.task.entities[taskId+'_sub_1'].notes).toBe('Check');
  expect(()=>occurrence(state,id,'2026-03-15',date)).toThrow('INVALID_PARAMS');
});

function completionRule() {
  const s = snapshot.parse(fixture());
  s.globalConfig!.misc!.startOfNextDayTime = '04:30';
  s.task.entities.t.created = new Date('2026-03-01T12:00:00').getTime();
  const add = createRecurrence(s,'t','new',2,'DAILY',{repeatFromCompletionDate:true});
  const paused = apply(s,add,add.payload);
  const resume = resumeRecurrence(paused,'new','2026-02-28');
  return apply(paused,resume,resume.payload);
}

const anchor = (s: ReturnType<typeof completionRule>, extra: object = {}) => apply(s,{
  actionType:'[TaskRepeatCfg] Update TaskRepeatCfg',entityType:'TASK_REPEAT_CFG',opType:'UPD',entityId:'new',
},{actionPayload:{taskRepeatCfg:{id:'new',changes:{
  startDate:'2026-03-03',lastTaskCreationDay:'2026-03-03',...extra,
}}},entityChanges:[]});

test('complete_task recovers only the missing rule effect without re-stamping doneOn', () => {
  const s=completionRule();
  const prepare=()=>commands.complete_task.prepare(s,{id:'t',expectedSeq:1});
  Object.assign(s.task.entities.t,{isDone:true,doneOn:new Date('2026-03-03T12:00:00').getTime()});
  const effect=prepare();
  expect(effect.entityType).toBe('TASK_REPEAT_CFG');
  const restored=apply(s,effect,effect.payload);
  expect(restored.task.entities.t.doneOn).toBe(s.task.entities.t.doneOn);
  expect(restored.taskRepeatCfg!.entities.new.startDate).toBe('2026-03-03');
  expect(()=>commands.complete_task.prepare(restored,{id:'t',expectedSeq:2})).toThrow('CONFLICT');
  s.taskRepeatCfg!.entities.new.lastTaskCreationDay='2026-03-05';
  expect(prepare).toThrow('CONFLICT');
});

test('wait-only keeps the weekly weekday and blocks open instances', () => {
  const s=snapshot.parse(fixture());
  s.task.entities.t.created=new Date('2026-03-01T12:00:00').getTime();
  const add=createRecurrence(s,'t','new',1,'WEEKLY',{waitForCompletion:true});
  const state=apply(s,add,add.payload);
  expect(state.taskRepeatCfg!.entities.new).toMatchObject({
    sunday:true, monday:false, tuesday:false, wednesday:false, thursday:false, friday:false, saturday:false,
  });
  state.taskRepeatCfg!.entities.new.isPaused=false;
  const plan=()=>occurrence(state,'new','2026-03-08','2026-03-03');
  expect(dueAfterWait(state,'t','2026-03-17')).toBeUndefined();
  expect(plan).toThrow('CONFLICT');
  Object.assign(state.task.entities.t,{isDone:true,doneOn:new Date('2026-03-03T12:00:00').getTime()});
  expect(plan().taskId).toBe('rpt_new_2026-03-08');
  expect(dueAfterWait(state,'t','2026-03-03')).toBeUndefined();
  expect(dueAfterWait(state,'t','2026-03-17')).toEqual({id:'new',date:'2026-03-15'});
  expect(occurrence(state,'new','2026-03-15','2026-03-17').changes).toHaveLength(2);
  expect(()=>createRecurrence(s,'t','new',1,'DAILY',{waitForCompletion:false,repeatFromCompletionDate:true})).toThrow('INVALID_PARAMS');
});

test('after completion uses the logical finish day, waits for SP and resumes only the missing cursor', () => {
  const s = completionRule();
  const plan = (state:typeof s) => occurrence(state,'new','2026-03-05','2026-03-03');
  expect(()=>anchor(s)).toThrow('CONFLICT');
  expect(()=>plan(s)).toThrow('CONFLICT');
  Object.assign(s.task.entities.t,{isDone:true,doneOn:new Date('2026-03-04T04:29:00').getTime()});
  expect(()=>occurrence(s,'new','2026-03-03','2026-03-03')).toThrow('CONFLICT');
  expect(()=>anchor(s,{lastTaskCreationDay:'2026-03-04'})).toThrow('DELTA');
  expect(()=>anchor(s,{repeatEvery:1})).toThrow('DELTA');
  const done = anchor(s);
  expect(done.taskRepeatCfg!.entities.new).toMatchObject({
    startDate:'2026-03-03',lastTaskCreationDay:'2026-03-03',lastTaskCreation:new Date('2026-03-01T12:00:00').getTime(),
  });
  const [add,advance] = plan(done).changes;
  const prefix = apply(done,add,add.payload);
  expect(plan(prefix).changes).toEqual([advance]);
  const final = apply(prefix,advance,advance.payload);
  expect(plan(final).changes).toEqual([]);
  expect(()=>occurrence(final,'new','2026-03-07','2026-03-05')).toThrow('CONFLICT');
  expect(()=>skipOccurrence(done,'new','2026-03-05','2026-03-03')).toThrow('UNSUPPORTED');
  validate(final);
});

test('an unfinished archive member blocks both new generation and incoming creation', () => {
  const s = completionRule();
  Object.assign(s.task.entities.t,{isDone:true,doneOn:new Date('2026-03-03T12:00:00').getTime()});
  const done = anchor(s);
  const plan = () => occurrence(done,'new','2026-03-05','2026-03-03');
  const [add] = plan().changes;
  Object.assign(done.archiveYoung!.task.entities.a,{repeatCfgId:'new',created:new Date('2026-02-27T12:00:00').getTime()});
  expect(plan).toThrow('CONFLICT');
  expect(()=>apply(done,add,add.payload)).toThrow('CONFLICT');
});

test('after-completion weeks are stored as CUSTOM day intervals with a bounded multiplier', () => {
  const s = snapshot.parse(fixture());
  const make = (n:number) => createRecurrence(s,'t','new',n,'WEEKLY',{repeatFromCompletionDate:true});
  const add = make(2);
  expect(apply(s,add,add.payload).taskRepeatCfg!.entities.new).toMatchObject({
    quickSetting:'CUSTOM',repeatCycle:'DAILY',repeatEvery:14,repeatFromCompletionDate:true,waitForCompletion:true,
  });
  expect(()=>make(53)).toThrow('INVALID_PARAMS');
});

test('legacy cursor uses local creation day without rewriting the imported rule',()=>{
  const s=snapshot.parse(fixture());
  s.task.entities.t.created=new Date('2026-03-01T23:30:00').getTime();
  const add=createRecurrence(s,'t','new',1,'DAILY');
  expect(apply(structuredClone(s),add,add.payload).taskRepeatCfg!.entities.new).toMatchObject({
    sunday:false, monday:false, tuesday:false, wednesday:false, thursday:false, friday:false, saturday:false,
  });
  const state=apply(s,add,add.payload);
  const cfg=state.taskRepeatCfg!.entities.new;
  cfg.isPaused=false;
  cfg.lastTaskCreation=s.task.entities.t.created;
  delete cfg.lastTaskCreationDay;
  delete cfg.startDate;
  const before=structuredClone(cfg);
  expect(occurrence(state,'new','2026-03-01','2026-03-02').changes).toEqual([]);
  expect(occurrence(state,'new','2026-03-02','2026-03-02').changes).toHaveLength(2);
  expect(cfg).toEqual(before);
  delete cfg.lastTaskCreation;
  expect(()=>occurrence(state,'new','2026-03-02','2026-03-02')).toThrow('UNSUPPORTED');
});

test.each([['MONTHLY','2026-01-31','2026-02-28'],['YEARLY','2024-02-29','2025-02-28']] as const)(
  'clamped %s anchor is independent of host timezone',(cycle,source,date)=>{
    const s=snapshot.parse(fixture());
    s.task.entities.t.dueDay=source;
    s.task.entities.t.created=new Date(`${source}T12:00:00`).getTime();
    const add=createRecurrence(s,'t','new',1,cycle);
    const start=apply(s,add,add.payload);
    start.taskRepeatCfg!.entities.new.isPaused=false;
    expect(occurrence(start,'new',date,date).taskId).toBe('rpt_new_'+date);
  });

test.each([
  ['DAILY','2026-03-02'], ['WEEKLY','2026-03-08'], ['MONTHLY','2026-04-01'], ['YEARLY','2027-03-01'],
] as const)('materialize %s once and resume between SP actions', (repeatCycle, day) => {
  const start = snapshot.parse(fixture());
  start.task.entities.t.created = new Date('2026-03-01T12:00:00').getTime();
  const rule = createRecurrence(start,'t','new',1,repeatCycle);
  const s = apply(start,rule,rule.payload);
  const cfg = s.taskRepeatCfg!.entities.new;
  expect(() => occurrence(s,'new',day,day)).toThrow('INVALID_PARAMS');
  Object.assign(cfg,{isPaused:false, defaultEstimate: 123, priority:'medium', notes:'Template'});
  const {taskId,changes} = occurrence(s,'new',day,day);
  expect(taskId).toBe(`rpt_new_${day}`);
  expect(changes).toHaveLength(2);
  const pending = apply(s,changes[0],changes[0].payload);
  validate(pending);
  expect(pending.task.entities[taskId]).toMatchObject({
    dueDay:day, repeatCfgId:'new', tagIds:['g'], timeSpent:0, priority:2,
    timeEstimate:123, notes:'Template', created:new Date(`${day}T12:00:00`).getTime(),
  });
  expect(pending.tag.entities.g.taskIds).toContain(taskId);
  expect(occurrence(pending,'new',day,day).changes).toEqual(changes.slice(1));
  const next = apply(pending,changes[1],changes[1].payload);
  expect(occurrence(next,'new',day,day).changes).toEqual([]);
  expect(next.taskRepeatCfg?.entities.new.lastTaskCreationDay).toBe(day);
  expect(next.task.ids.filter(k => k === taskId)).toHaveLength(1);
});

test('generation never jumps a due date, duplicates an archived copy or drops a template', () => {
  const s = created();
  s.task.entities.t.created = new Date('2026-03-01T12:00:00').getTime();
  const cfg = s.taskRepeatCfg!.entities.new;
  const day = '2026-03-03';
  cfg.isPaused = false;
  const plan = () => occurrence(s, 'new', day, day);
  expect(plan).toThrow('CONFLICT');
  cfg.deletedInstanceDates = ['2026-03-02'];
  cfg.shouldInheritSubtasks = true;
  expect(plan).toThrow('UNSUPPORTED');
  cfg.shouldInheritSubtasks = false;
  const {taskId} = plan();
  s.archiveOld!.task.ids.push(taskId);
  s.archiveOld!.task.entities[taskId] = {...s.task.entities.t, id: taskId};
  expect(plan().changes.map(op => op.entityType)).toEqual(['TASK_REPEAT_CFG']);
  delete s.archiveOld;
  expect(plan).toThrow('MISSING_SLICE');
});

function created() {
  const s = snapshot.parse(fixture());
  const op = createRecurrence(s, 't', 'new');
  const next = apply(s, op, op.payload);
  expect(s.task.entities.t.repeatCfgId).toBeUndefined();
  expect(next.task.entities.t.repeatCfgId).toBe('new');
  expect(
    queries.get_recurrence.execute(
      { state: next, seq: 1, receivedAt: 123, clock: { lab: 1 }, seen: new Set<string>() },
      { id: 'new' },
    ),
  ).toMatchObject({
    isPaused: true,
    lastTaskCreationDay: '2026-03-01',
  });
  return next;
}
test('daily instance replay rejects wrong dates, skipped days and archived duplicates', () => {
  const s = created();
  s.task.entities.t.created = new Date('2026-03-01T12:00:00').getTime();
  const cfg = s.taskRepeatCfg!.entities.new;
  const id = 'rpt_new_2026-03-02';
  const task = { ...s.task.entities.t, id, dueDay: '2026-03-02', timeSpent: 0, timeSpentOnDay: {} };
  const op = {
    actionType: '[Task Shared] addTask',
    entityType: 'TASK',
    opType: 'CRT',
    entityId: id,
  };
  const replay = () =>
    apply(s, op, {
      actionPayload: {
        task,
        workContextType: 'PROJECT',
        workContextId: task.projectId,
        isAddToBottom: false,
        isAddToBacklog: false,
      },
      entityChanges: [],
    });
  expect(replay).toThrow('UNSUPPORTED');
  cfg.isPaused = false;
  const next = replay();
  validate(next);
  expect(next.task.entities[id].repeatCfgId).toBe('new');
  expect(next.project.entities.INBOX_PROJECT.taskIds).toContain(id);
  cfg.repeatEvery = 2;
  expect(replay).toThrow('DELTA');
  cfg.repeatEvery = 1;
  cfg.lastTaskCreationDay = task.dueDay;
  expect(replay).toThrow('DELTA');
  cfg.lastTaskCreationDay = '2026-03-01';
  task.dueDay = '2026-03-03';
  expect(replay).toThrow('REFERENCE');
  task.dueDay = '2026-03-02';
  cfg.deletedInstanceDates = [task.dueDay];
  expect(replay).toThrow('CONFLICT');
  cfg.deletedInstanceDates = [];
  s.archiveOld!.task.entities[id] = task;
  expect(replay).toThrow('REFERENCE');
});
test('skip keeps earlier exceptions and refuses duplicates and off-interval days', () => {
  const base = created();
  base.task.entities.t.created = new Date('2026-03-01T12:00:00').getTime();
  const edit = updateRecurrence(base, 'new', { repeatEvery: 2 });
  let state = apply(base, edit, edit.payload);
  const skip = (date: string) => skipOccurrence(state, 'new', date, '2026-03-01');
  expect(() => skip('2026-03-02')).toThrow('INVALID_PARAMS');
  for (const date of ['2026-03-03', '2026-03-05']) {
    const op = skip(date);
    state = apply(state, op, op.payload);
    expect(() => skip(date)).toThrow('CONFLICT');
  }
  expect(state.taskRepeatCfg?.entities.new.deletedInstanceDates).toEqual([
    '2026-03-03',
    '2026-03-05',
  ]);
});
test('skip checks immutable instance days in active tasks and both archive tiers', () => {
  const s = created();
  const skip = () => skipOccurrence(s, 'new', '2026-03-03', '2026-03-01');
  const t = s.task.entities.t;
  expect(skip).toThrow('UNSUPPORTED');
  t.created = new Date('2026-03-03T12:00:00').getTime();
  expect(skip).toThrow('CONFLICT');
  t.created = new Date('2026-03-01T12:00:00').getTime();
  t.dueDay = '2026-03-03';
  expect(skip).not.toThrow();
  for (const group of [s.archiveYoung!.task, s.archiveOld!.task]) {
    const id = 'rpt_new_2026-03-03';
    group.entities[id] = { ...t, id, dueDay: '2026-03-05' };
    group.ids.push(id);
    expect(skip).toThrow('CONFLICT');
    group.ids.pop();
    delete group.entities[id];
  }
});
test('paused daily edits only affect the rule; resume advances but never rewinds the cursor', () => {
  let s = created();
  const edit = updateRecurrence(s, 'new', { title: 'Series', repeatEvery: 2 });
  s = apply(s, edit, edit.payload);
  expect(s.task.entities.t.title).toBe('Synthetic');
  const resume = resumeRecurrence(s, 'new', '2026-03-10');
  s = apply(s, resume, resume.payload);
  expect(s.taskRepeatCfg?.entities.new).toMatchObject({
    title: 'Series',
    repeatEvery: 2,
    isPaused: false,
    lastTaskCreationDay: '2026-03-10',
  });
  expect(() => updateRecurrence(s, 'new', { repeatEvery: 3 })).toThrow('UNSUPPORTED');
  const pause = pauseRecurrence(s, 'new');
  s = apply(s, pause, pause.payload);
  const earlier = resumeRecurrence(s, 'new', '2026-03-02');
  expect(apply(s, earlier, earlier.payload).taskRepeatCfg?.entities.new.lastTaskCreationDay).toBe(
    '2026-03-10',
  );
  validate(s);
});
test('shared delete unlinks all copies without removing tasks or changing other rules', () => {
  const s = created();
  s.archiveYoung!.task.entities.a.repeatCfgId = 'new';
  s.archiveOld!.task = structuredClone(s.archiveYoung!.task);
  s.archiveYoung!.task.ids = ['other'];
  s.archiveYoung!.task.entities = {
    other: { ...s.archiveOld!.task.entities.a, id: 'other' },
  };
  s.task.entities.b.repeatCfgId = 'r';
  const op = deleteRecurrence(s, 'new', 'Synthetic');
  const next = applyRecurrence(s, op, op.payload);
  expect(next.taskRepeatCfg?.ids).toEqual(['r']);
  expect(next.task.entities.b.repeatCfgId).toBe('r');
  for (const t of [
    next.task.entities.t,
    next.archiveYoung!.task.entities.other,
    next.archiveOld!.task.entities.a,
  ])
    expect(t.repeatCfgId).toBeUndefined();
  expect(s.archiveOld!.task.entities.a.repeatCfgId).toBe('new');
  expect(s.task.entities.t.repeatCfgId).toBe('new');
  validate(next);
  expect(() => applyRecurrence(s, { ...op, entityIds: ['r'] }, op.payload)).toThrow('REFERENCE');
  expect(() => applyRecurrence(s, op, { ...op.payload, entityChanges: [{}] })).toThrow('DELTA');
  expect(() => applyRecurrence(s, { ...op, opType: 'UPD' }, op.payload)).toThrow('UNSUPPORTED');
});
test('rejects unsafe bindings, invalid edits, timed pauses and unconfirmed deletes', () => {
  const s = created();
  expect(() => createRecurrence(s, 't', 'extra')).toThrow('UNSUPPORTED');
  expect(() => createRecurrence(s, 'b', 'new')).toThrow('REFERENCE');
  expect(() => updateRecurrence(s, 'new', { repeatEvery: 0 })).toThrow('INVALID_PARAMS');
  expect(() => deleteRecurrence(s, 'new', 'wrong')).toThrow('FORBIDDEN');
  expect(() => pauseRecurrence(s, 'new')).toThrow('UNSUPPORTED');
  s.taskRepeatCfg!.entities.new.resumeOnDay = '2026-03-10';
  expect(() => resumeRecurrence(s, 'new', '2026-03-08')).toThrow('UNSUPPORTED');
});
