import { randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/server';
import { reduce } from '../vendor/reducers.js';
import { connect, type Cursor } from '../src/client';
import { commands, execute, logicalDay, type Change } from '../src/commands';
import { runFlow } from '../src/flows';
import { occurrence } from '../src/recurrence';
import { apply, validate } from '../src/state';
import { sessions } from '../src/sessions';

type Writer = ReturnType<typeof connect>;
function prepare(writer: Writer, base: Cursor, name: string, input: object, change: Change) {
  const expected = apply(structuredClone(base.state),change,change.payload);
  validate(expected);
  return writer.prepare(base,change,{name,input:{...input,expectedSeq:base.seq}},expected);
}

export async function treeRace(config: NodeJS.ProcessEnv, moveFirst: boolean) {
  const left = connect(config);
  const right = connect({...config, SP_CLIENT_ID:randomUUID()});
  let base = await left();
  const title = `SP-LAB-${randomUUID()}`;
  const create = async (name: keyof typeof commands, args: object) => {
    const r = await execute(left,base,name,{...args,expectedSeq:base.seq},true);
    base = r.next;
    return r.data.id!;
  };
  const targetProjectId = await create('create_project',{title});
  const parentId = await create('create_task',{title,projectId:'INBOX_PROJECT'});
  const id = await create('create_subtask',{title,parentId});
  const sibling = await create('create_subtask',{title,parentId});
  await create('add_time_spent',{id,date:'2026-03-01',duration:60000});
  const peer = await right();
  const move = {id:parentId,targetProjectId,expectedSeq:base.seq};
  const edit = {id,notes:title,expectedSeq:base.seq};
  const a = await prepare(left,base,'move_task',move,commands.move_task.prepare(base.state,move));
  const b = await prepare(right,peer,'update_task',edit,commands.update_task.prepare(peer.state,edit));
  const [first,second] = moveFirst ? [a,b] : [b,a];
  await (await first.submit()).confirm();
  await expect(second.submit()).rejects.toThrow('APPLIED_REFRESH');
  for (const cursor of [await left(base),await right(peer),await connect(config)()]) {
    const s = cursor.state;
    expect(cursor.seq).toBe(base.seq+2);
    expect(cursor.seen.has(a.id) && cursor.seen.has(b.id)).toBe(true);
    expect(s.project.entities[targetProjectId].taskIds).toEqual([parentId]);
    expect(s.project.entities.INBOX_PROJECT.taskIds).not.toContain(parentId);
    expect(s.task.entities[parentId]).toMatchObject({projectId:targetProjectId,subTaskIds:[id,sibling],timeSpent:60000});
    expect(s.task.entities[id]).toMatchObject({parentId,projectId:targetProjectId,notes:title,timeSpent:60000});
    expect(s.task.entities[sibling]).toMatchObject({parentId,projectId:targetProjectId,timeSpent:0});
    validate(s);
  }
  expect(await left.pending()).toBeUndefined();
  expect(await right.pending()).toBeUndefined();
}

export async function delayedRetry(config: NodeJS.ProcessEnv, peerTask: 't'|'b') {
  const writer=connect(config);
  const peer=connect({...config,SP_CLIENT_ID:randomUUID()});
  const start=await writer();
  const input={id:'t',notes:randomUUID(),expectedSeq:start.seq};
  const queued=await prepare(writer,start,'update_task',input,commands.update_task.prepare(start.state,input));
  const title=randomUUID();
  const {next}=await execute(peer,await peer(),'update_task',{id:peerTask,title,expectedSeq:start.seq},true);
  const restart=connect(config);
  const current=await restart();
  expect(current.seq).toBe(next.seq);
  await expect(runFlow(restart,current,'sync_push',{operationId:queued.id},true)).rejects.toMatchObject({
    message:'APPLIED_REFRESH',data:{operationId:queued.id,id:'t',status:'confirmed'},
  });
  expect(await restart.pending()).toBeUndefined();
  for (const cursor of [await peer(next),await connect(config)()]) {
    expect(cursor.seq).toBe(next.seq+1);
    expect(cursor.seen.has(queued.id)).toBe(true);
    expect(cursor.state.task.entities.t.notes).toBe(input.notes);
    expect(cursor.state.task.entities[peerTask].title).toBe(title);
  }
}

export async function cascadeRace(config: NodeJS.ProcessEnv, deleteFirst: boolean) {
  const writer = connect(config);
  const peer = connect({...config, SP_CLIENT_ID:randomUUID()});
  const title = `SP-LAB-${randomUUID()}`;
  const parent = await execute(writer,await writer(),'create_task',{title,projectId:'INBOX_PROJECT',expectedSeq:1},true);
  const parentId = parent.data.id!;
  const child = await execute(writer,parent.next,'create_subtask',{title,parentId,expectedSeq:2},true);
  const id = child.data.id!;
  const other = await peer();
  const remove = {id:parentId,title,children:[{id,title}],expectedSeq:3};
  const edit = {id,notes:randomUUID(),expectedSeq:3};
  const a = await prepare(writer,child.next,'delete_task',remove,commands.delete_task.prepare(child.next.state,remove));
  const b = await prepare(peer,other,'update_task',edit,commands.update_task.prepare(other.state,edit));
  const [winner,loser] = deleteFirst ? [a,b] : [b,a];
  await (await winner.submit()).confirm();
  await expect(loser.submit()).rejects.toThrow('CONFLICT');
  for (const cursor of [await writer(child.next),await peer(other),await connect(config)()]) {
    expect(cursor.seq).toBe(4);
    expect(cursor.seen.has(winner.id)).toBe(true);
    expect(cursor.seen.has(loser.id)).toBe(false);
    expect(cursor.state.project.entities.INBOX_PROJECT.taskIds?.includes(parentId)).toBe(!deleteFirst);
    if (deleteFirst) {
      expect(cursor.state.task.entities[id]).toBeUndefined();
      expect(cursor.state.task.entities[parentId]).toBeUndefined();
    } else {
      expect(cursor.state.task.entities[id]).toMatchObject({parentId,notes:edit.notes});
      expect(cursor.state.task.entities[parentId].subTaskIds).toEqual([id]);
    }
    validate(cursor.state);
  }
}

export async function membershipRace(config: NodeJS.ProcessEnv, deleteFirst:boolean) {
  const writer=connect(config), peer=connect({...config,SP_CLIENT_ID:randomUUID()});
  let base=await writer();
  const title=`SP-LAB-${randomUUID()}`;
  const create=async(parentId?:string)=>{
    const r=await execute(writer,base,parentId?'create_subtask':'create_task',
      {title,expectedSeq:base.seq,...(parentId?{parentId}:{projectId:'INBOX_PROJECT'})},true);
    base=r.next;
    return r.data.id!;
  };
  const parentId=await create(), child=await create(parentId), source=await create(), id=await create(source);
  const other=await peer();
  const remove={id:parentId,title,children:[{id:child,title}],expectedSeq:base.seq};
  const move={id,parentId,afterTaskId:child,expectedSeq:base.seq};
  const a=await prepare(writer,base,'delete_task',remove,commands.delete_task.prepare(base.state,remove));
  const b=await prepare(peer,other,'move_subtask',move,commands.move_subtask.prepare(other.state,move));
  const [winner,loser]=deleteFirst?[a,b]:[b,a];
  await (await winner.submit()).confirm();
  await expect(loser.submit()).rejects.toThrow('CONFLICT');
  for (const cursor of [await writer(base),await peer(other),await connect(config)()]) {
    expect(cursor.seq).toBe(base.seq+1);
    expect(cursor.seen.has(loser.id)).toBe(false);
    const tasks=cursor.state.task.entities;
    expect(tasks[id]?.parentId).toBe(deleteFirst?source:parentId);
    expect(tasks[source].subTaskIds).toEqual(deleteFirst?[id]:[]);
    expect(tasks[parentId]?.subTaskIds).toEqual(deleteFirst?undefined:[child,id]);
    validate(cursor.state);
  }
  expect(await writer.pending()).toBeUndefined();
  expect(await peer.pending()).toBeUndefined();
}

// Pause the real DEL after its final GET. Both authors and every request use Compose.
export async function membershipAfterPreflight(config: NodeJS.ProcessEnv, tree: boolean) {
  const writer=connect(config), peer=connect({...config,SP_CLIENT_ID:randomUUID()});
  const title=`SP-LAB-${randomUUID()}`;
  const root=await execute(writer,await writer(),'create_task',{title,projectId:'INBOX_PROJECT',expectedSeq:1},true);
  const parentId=root.data.id!;
  const known=tree ? await execute(writer,root.next,'create_subtask',{title,parentId,expectedSeq:2},true) : undefined;
  const base=known?.next ?? root.next;
  const input={id:parentId,title,expectedSeq:base.seq,...(known && {children:[{id:known.data.id!,title}]})};
  const change=commands.delete_task.prepare(base.state,input);
  const del=await prepare(writer,base,'delete_task',input,change);
  const other=await peer();
  const child=await prepare(peer,other,'create_subtask',{title,parentId},
    commands.create_subtask.prepare(other.state,{title,parentId,expectedSeq:other.seq}));
  const send=globalThis.fetch;
  let inserted:Cursor|undefined;
  const gate=vi.spyOn(globalThis,'fetch').mockImplementation(async (resource,init)=>{
    if (init?.method==='POST' && JSON.parse(String(init.body)).ops[0].id===del.id) {
      const reply=await child.submit();
      await reply.confirm();
      inserted=reply.next;
    }
    return send(resource,init);
  });
  try {
    await expect(del.submit()).rejects.toMatchObject({
      message:'CASCADE_CONFLICT',serverSeq:base.seq+2,operationId:del.id,
    });
    await expect(del.submit()).rejects.toThrow('OUTBOX');
  } finally { gate.mockRestore(); }
  const rows=await fetch(`${config.SP_SYNC_URL}/api/sync/ops?sinceSeq=${base.seq}&limit=3`,{
    headers:{Authorization:`Bearer ${config.SP_SYNC_TOKEN}`},redirect:'error',
  }).then(r=>r.json());
  expect(rows.ops.map(({op}:{op:{id:string}})=>op.id)).toEqual([child.id,del.id]);
  const s=inserted!.state;
  const unexpected=s.task.entities[parentId].subTaskIds!.at(-1)!;
  expect(base.state.task.entities[unexpected]).toBeUndefined();
  expect(s.task.entities[unexpected].parentId).toBe(parentId);
  const replay=()=>reduce({...s,tasks:s.task,projects:s.project},{type:change.actionType,...change.payload.actionPayload});
  // The headless devError throws on singular orphan detection; production SP logs and continues.
  if (tree) expect(replay().tasks.entities[unexpected]).toBeUndefined();
  else expect(replay).toThrow('REDUCER');
  const restart=connect(config);
  await expect(restart()).rejects.toThrow('CASCADE_CONFLICT');
  const server=createServer(config);
  const client=new Client({name:'cascade',version:'1'});
  const [a,b]=InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  try {
    for (const name of ['get_sync_conflicts','get_pending_operations','sync_push']) {
      const r=await client.callTool({name,arguments:name==='sync_push'?{operationId:del.id}:{}});
      expect(r.isError).toBe(true);
      expect(r.structuredContent).toEqual({lastAcceptedSeq:null,error:{
        code:'CASCADE_CONFLICT',serverSeq:base.seq+2,operationId:del.id,
      }});
    }
  } finally { await client.close(); await server.close(); }
  await expect(peer()).rejects.toMatchObject({
    message:'CASCADE_CONFLICT',serverSeq:base.seq+2,operationId:undefined,
  });
  expect((await restart.pending())?.id).toBe(del.id);
  expect((await peer.pending())).toBeUndefined();
}

// A historical session is addressed by context/day, not by the task being archived.
export async function archiveAfterPreflight(config: NodeJS.ProcessEnv, archiveFirst: boolean) {
  const peerConfig = {...config, SP_CLIENT_ID: randomUUID()};
  const writer = connect(config), peer = connect(peerConfig);
  const created = await execute(writer, await writer(), 'create_task', {
    projectId:'INBOX_PROJECT', title:`SP-LAB-${randomUUID()}`, expectedSeq:1,
  }, true);
  const id = created.data.id!;
  const {next:base} = await execute(writer, created.next, 'complete_task', {id,expectedSeq:2}, true);
  const other = await peer();
  const date = '2026-03-01';
  const day = {id:'TODAY', contextType:'TAG', date, startAt:Date.parse(date+'T09:00:00Z'), expectedSeq:3};
  const task = {id, expectedSeq:3};
  const move = commands.archive_task.prepare(base.state, task);
  const edit = commands.update_work_session.prepare(other.state, day);
  const archive = await prepare(writer,base,'archive_task',task,move);
  const session = await prepare(peer,other,'update_work_session',day,edit);
  const [first,second] = archiveFirst ? [archive,session] : [session,archive];
  const send = globalThis.fetch;
  const gate = vi.spyOn(globalThis,'fetch').mockImplementation(async (resource,init) => {
    if (init?.method === 'POST' && JSON.parse(String(init.body)).ops[0].id === second.id)
      await (await first.submit()).confirm();
    return send(resource,init);
  });
  try {
    if (archiveFirst) await expect(second.submit()).rejects.toThrow('UNCONFIRMED');
    else await expect(second.submit()).rejects.toMatchObject({
      message:'CASCADE_CONFLICT',serverSeq:5,operationId:archive.id,
    });
  } finally { gate.mockRestore(); }
  const log = await fetch(`${config.SP_SYNC_URL}/api/sync/ops?sinceSeq=3&limit=3`, {
    headers:{Authorization:`Bearer ${config.SP_SYNC_TOKEN}`},redirect:'error',
  }).then(r => r.json());
  expect(log.ops.map(({op}:{op:{id:string}}) => op.id)).toEqual([first.id,second.id]);
  // Inspect the effect of each serialization separately; neither may be published as proven.
  const actions = archiveFirst ? [move,edit] : [edit,move];
  const after = actions.reduce((s,c) => apply(s,{...c,timestamp:Date.now()},c.payload),structuredClone(base.state));
  expect(sessions(after,'TAG','TODAY',date,date)).toMatchObject([
    {tier:archiveFirst?'active':'young',date,startAt:day.startAt},
  ]);
  expect(after.archiveYoung?.task.entities[id].id).toBe(id);
  const restart = connect(archiveFirst ? peerConfig : config);
  await expect(restart()).rejects.toThrow(archiveFirst?'CLOCK':'CASCADE_CONFLICT');
  expect((await restart.pending())?.id).toBe(second.id);
  await expect(second.submit()).rejects.toThrow('OUTBOX');
}

export async function independentTimeRace(config: NodeJS.ProcessEnv, rounding:boolean, addFirst:boolean) {
  const writer=connect(config), peer=connect({...config,SP_CLIENT_ID:randomUUID()});
  const date='2026-03-01';
  const name=rounding?'round_time_spent':'update_worklog';
  // SP rounds to whole minutes before applying the interval. Seed a full minute.
  const {next:base}=await execute(writer,await writer(),'update_worklog',{id:'t',date,duration:60000,expectedSeq:1},true);
  const input={id:'t',date,expectedSeq:2,...(rounding?{roundTo:'5M',isRoundUp:true}:{duration:120000})};
  const add={id:'b',date,duration:60000,expectedSeq:2};
  const other=await peer();
  const a=await prepare(writer,base,name,input,commands[name].prepare(base.state,input));
  const b=await prepare(peer,other,'add_time_spent',add,commands.add_time_spent.prepare(other.state,add));
  const [first,second]=addFirst?[b,a]:[a,b];
  await (await first.submit()).confirm();
  await expect(second.submit()).rejects.toThrow('APPLIED_REFRESH');
  for (const cursor of [await writer(base),await peer(other),await connect(config)()]) {
    expect(cursor.seq).toBe(4);
    const timeSpent=rounding?300000:120000;
    expect(cursor.state.task.entities.t).toMatchObject({timeSpent,timeSpentOnDay:{[date]:timeSpent}});
    expect(cursor.state.task.entities.b).toMatchObject({timeSpent:61250,timeSpentOnDay:{[date]:61250}});
    validate(cursor.state);
  }
  expect(await writer.pending()).toBeUndefined();
  expect(await peer.pending()).toBeUndefined();
}

export async function delayedTimer(config:NodeJS.ProcessEnv) {
  const writer=connect(config), peer=connect({...config,SP_CLIENT_ID:randomUUID()});
  const base=await writer();
  const date='2026-03-01',sessionId=randomUUID(),startedAt=Date.now()-120000;
  await writer.start!({id:'t',date,startedAt,sessionId,root:base.seen.values().next().value!},base);
  const timer=(await writer.timer!())!;
  const change=commands.add_time_spent.prepare(base.state,{id:'t',expectedSeq:1,date,duration:60000});
  const queued=await writer.prepare(base,change,{name:'stop_timer',input:{sessionId,expectedSeq:1,endedAt:startedAt+60000}},
    apply(structuredClone(base.state),change,change.payload),timer.sealed);
  const title=randomUUID();
  const {next}=await execute(peer,await peer(),'update_task',{id:'t',title,expectedSeq:1},true);
  const restart=connect(config);
  await expect(runFlow(restart,await restart(),'sync_push',{operationId:queued.id},true)).rejects.toMatchObject({
    message:'APPLIED_REFRESH',data:{operationId:queued.id,status:'confirmed'},
  });
  expect(await restart.timer!()).toBeUndefined();
  expect(await restart.pending()).toBeUndefined();
  for (const cursor of [await peer(next),await connect(config)()]) {
    expect(cursor.seq).toBe(3);
    expect(cursor.seen.has(queued.id)).toBe(true);
    expect(cursor.state.task.entities.t).toMatchObject({title,timeSpent:61250,timeSpentOnDay:{[date]:61250}});
  }
}

export async function timeRace(config: NodeJS.ProcessEnv, name:'update_worklog'|'round_time_spent') {
  const writer = connect(config);
  const peer = connect({...config, SP_CLIENT_ID:randomUUID()});
  const args = {id:'t',date:'2026-03-01'};
  const {next} = await execute(writer,await writer(),'update_worklog',{...args,duration:60000,expectedSeq:1},true);
  const input = {...args,expectedSeq:2,...(name==='update_worklog'?{duration:120000}:{roundTo:'5M',isRoundUp:true})};
  const stale = await prepare(writer,next,name,input,commands[name].prepare(next.state,input));
  await execute(peer,await peer(),'add_time_spent',{...args,expectedSeq:2,duration:30000},true);
  await expect(stale.submit()).rejects.toThrow('CONFLICT');
  const latest = await connect(config)();
  expect(latest.seq).toBe(3);
  expect(latest.seen.has(stale.id)).toBe(false);
  expect(latest.state.task.entities.t).toMatchObject({timeSpent:90000,timeSpentOnDay:{[args.date]:90000}});
}

export async function generatorRace(config: NodeJS.ProcessEnv, existing?:string) {
  const left = connect(config);
  const right = connect({...config, SP_CLIENT_ID:randomUUID()});
  let state = await left();
  const title = existing ? state.state.task.entities[existing].title : `SP-LAB-${randomUUID()}`;
  if (!existing) {
    const task = await execute(left,state,'create_task',{expectedSeq:1,projectId:'INBOX_PROJECT',title},true);
    existing=task.data.id!;
    state = (await execute(left,task.next,'plan_for_today',{expectedSeq:2,id:existing},true)).next;
  }
  const rule = await execute(left,state,'create_recurrence',{expectedSeq:state.seq,id:existing,repeatEvery:1},true);
  const id = rule.data.id!;
  const {next:base} = await execute(left,rule.next,'resume_recurrence',{expectedSeq:rule.next.seq,id},true);
  const today = logicalDay(base.state).today;
  const start = base.state.task.entities[existing].dueDay!;
  const date = new Date(Date.parse(start)+86400000).toISOString().slice(0,10);
  if (state.seq===1) expect(date).toBe(today);
  const peer = await right();
  const input = {id,date};
  const queued = await Promise.all(([ [left,base], [right,peer] ] as const).map(([writer,cursor]) => {
    const change = occurrence(cursor.state,id,date,today).changes[0];
    return prepare(writer,cursor,'generate_occurrence',input,change);
  }));
  const results = await Promise.allSettled(queued.map(q=>q.submit()));
  for (const result of results) {
    if (result.status === 'fulfilled') await result.value.confirm();
    else expect(result.reason.message).toBe('CONFLICT');
  }
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  expect(await left.pending()).toBeUndefined();
  expect(await right.pending()).toBeUndefined();
  // Simulate process exit between the accepted create and the cursor action.
  const restart = connect(config);
  const partial = await restart();
  expect(partial.seq).toBe(base.seq+1);
  expect(partial.state.taskRepeatCfg?.entities[id].lastTaskCreationDay).toBe(start);
  const result = await runFlow(restart,partial,'generate_occurrence',{...input,expectedSeq:partial.seq},true);
  expect(result.data).toMatchObject({status:'confirmed',count:1});
  const copy = `rpt_${id}_${date}`;
  for (const cursor of [await left(base),await right(peer),await connect(config)()]) {
    const s = cursor.state;
    expect(cursor.seq).toBe(base.seq+2);
    expect(s.taskRepeatCfg?.entities[id].lastTaskCreationDay).toBe(date);
    expect(s.task.entities[copy]).toMatchObject({title,repeatCfgId:id,dueDay:date});
    expect(s.project.entities.INBOX_PROJECT.taskIds?.filter(k=>k===copy)).toEqual([copy]);
    expect(s.task.ids.filter(k=>s.task.entities[k].repeatCfgId === id)).toHaveLength(2);
    validate(s);
  }

  // Insert a real peer edit after the next creation, before its verification GET.
  const nextDate = new Date(Date.parse(date)+86400000).toISOString().slice(0,10);
  const nextCopy = `rpt_${id}_${nextDate}`;
  const fetchReal = globalThis.fetch;
  let inserted = false;
  const intercept = vi.spyOn(globalThis,'fetch').mockImplementation(async (url,init) => {
    const response = await fetchReal(url,init);
    if (!inserted && init?.method === 'POST') {
      inserted = true;
      const current = await right();
      await execute(right,current,'create_task',{
        expectedSeq:current.seq,projectId:'INBOX_PROJECT',title:`SP-LAB-${randomUUID()}`,
      },true);
    }
    return response;
  });
  try {
    const stopped = await runFlow(restart,result.next,'generate_occurrence',
      {id,date:nextDate,expectedSeq:result.next.seq},true);
    expect(stopped).toMatchObject({
      error:{message:'APPLIED_REFRESH'},
      data:{status:'partial',count:2,createdTaskIds:[nextCopy],operationIds:[expect.any(String)]},
    });
    expect(stopped.next.seq).toBe(result.next.seq+2);
    expect(stopped.next.state.taskRepeatCfg?.entities[id].lastTaskCreationDay).toBe(date);
    expect(await restart.pending()).toBeUndefined();
  } finally { intercept.mockRestore(); }
  const resumed = connect(config);
  const prefix = await resumed();
  const done = await runFlow(resumed,prefix,'generate_occurrence',
    {id,date:nextDate,expectedSeq:prefix.seq},true);
  expect(done.data).toMatchObject({status:'confirmed',count:1,createdTaskIds:[]});
  const final = await connect(config)();
  expect(final.seq).toBe(prefix.seq+1);
  expect(final.state.taskRepeatCfg?.entities[id].lastTaskCreationDay).toBe(nextDate);
  expect(final.state.project.entities.INBOX_PROJECT.taskIds?.filter(k=>k===nextCopy)).toEqual([nextCopy]);
}
