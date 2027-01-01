import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encrypt, clearSessionKeyCache } from '../vendor/encryption';
import { connect } from '../src/client';
import { sample,m } from './replay-metrics.mjs';

const [mode, ...args]=process.argv.slice(2);
async function reader() {
  const [port,phase,total,first,salts,pageSize]=args;
  assert(/^\d+$/.test(port));
  const pull=connect({SP_SYNC_URL:`http://127.0.0.1:${port}`,SP_SYNC_TOKEN:'lab',
    SP_SYNC_DIAGNOSTICS:phase==='interrupt'?'true':'false',
    SP_CHECKPOINT_DIR:process.env.LAB_CACHE,
    SP_ENCRYPTION_PASSWORD:process.env.LAB_PASSWORD,SP_MODE:'read-only'});
  const n=Number(total)-Number(first)+1;
  if(n>200*Number(pageSize)){
    await assert.rejects(sample(phase,()=>pull()),/PROFILE_FAILED/);
    assert(m.error==='PAGE_LIMIT' && m.limit==='pages' && m.pages===200);
    return;
  }
  const base=await sample(phase,()=>pull());
  if(phase.startsWith('append')){
    const delta=Number(phase.slice(6));
    assert(base.seq===Number(total) && pull.checkpointStatus()==='restored' && m.applied===delta);
    const full=await sample('comparison',()=>pull(undefined,true));
    assert.deepEqual(base,full);
    return;
  }
  if(phase==='resume'){
    assert(base.seq===Number(total) && pull.checkpointStatus()==='resuming' && m.applied===n-Number(pageSize));
    return;
  }
  if(phase==='restore'){
    assert(base.seq===Number(total) && pull.checkpointStatus()==='restored' && !m.applied && !m.misses);
    return;
  }
  assert(base.seq===Number(total) && m.first===Number(first) && m.applied===n &&
    m.distinctSalts===Number(salts) && m.hits+m.misses===n && m.misses>=Number(salts) &&
    (Number(salts)>256 || m.misses===Number(salts)));
  if(phase==='restart' || phase==='save') return;
  await sample('warm',()=>pull(base));
  assert(m.applied===0 && m.misses===0);
  process.send('advance');
  await once(process,'message');
  const next=await sample('delta',()=>pull(base));
  assert(next.seq===base.seq+1 && m.applied===1 && next.state!==base.state);
  await sample('rebuild',()=>pull());
  assert(m.applied===n+1);
}

async function lab(){
  const [total=3262,tasks=100,salts=1,first=1,pageSize=500]=args.slice(0,5).map(Number);
  const order=args[5]??'cyclic';
  assert(['cyclic','grouped','random'].includes(order));
  assert([total,tasks,salts,first,pageSize].every(n=>Number.isSafeInteger(n)&&n>0));
  assert(first<=total && salts<=total-first+1 && pageSize<=500);
  const password=randomUUID();
  const ids=Array.from({length:tasks},(_,i)=>`t${i}`);
  const state={
    task:{ids,entities:Object.fromEntries(ids.map(id=>[id,{id,title:'Lab',projectId:'p',
      subTaskIds:[],tagIds:[],timeSpentOnDay:{},isDone:false}]))},
    project:{ids:['p'],entities:{p:{id:'p',title:'Lab',taskIds:ids,backlogTaskIds:[]}}},
    tag:{ids:[],entities:{}},
  };
  const rows=[];
  const positions=Array.from({length:total-first+1},(_,i)=>first+i);
  if(order==='random'){
    let seed=110;
    for(let i=positions.length-1;i>0;i--){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const j=seed%(i+1);
      [positions[i],positions[j]]=[positions[j],positions[i]];
    }
  }
  const groups=Array.from({length:salts},()=>[]);
  positions.forEach((n,i)=>groups[order==='grouped'?Math.floor(i*salts/positions.length):i%salts].push(n));
  for(let i=1;i<=(mode==='delta'?1101:1);i++) groups[0].push(total+i);
  for(let i=0;i<salts;i++){
    clearSessionKeyCache();
    for(const n of groups[i]){
      const full=n===first;
      const payload=full?state:{actionPayload:{task:{id:'t0',changes:{_hideSubTasksMode:1+n%2}}},entityChanges:[]};
      rows[n]={serverSeq:n,receivedAt:Date.now(),op:{
        id:randomUUID(),timestamp:Date.now(),clientId:'lab',schemaVersion:4,
        vectorClock:{lab:n},isPayloadEncrypted:true,payload:await encrypt(JSON.stringify(payload),password),
        ...(full?{opType:'SYNC_IMPORT',entityType:'ALL',actionType:'[SP_ALL] Load(import) all data'}:
          {opType:'UPD',entityType:'TASK',entityId:'t0',actionType:'[Task] Update Task Ui'}),
      }};
    }
  }
  let latestSeq=total;
  const server=createServer((req,res)=>{
    assert.equal(req.method,'GET');
    const url=new URL(req.url,'http://127.0.0.1');
    assert.equal(url.pathname,'/api/sync/ops');
    const since=Number(url.searchParams.get('sinceSeq'));
    const start=Math.max(since+1,first);
    const end=Math.min(start+Math.min(pageSize,Number(url.searchParams.get('limit'))),latestSeq+1);
    res.end(JSON.stringify({latestSeq,ops:rows.slice(start,end),hasMore:end<=latestSeq,
      snapshotVectorClock:since<first?{lab:first}:undefined}));
  }).listen(0,'127.0.0.1');
  await once(server,'listening');
  const cache=mode!=='lab'?mkdtempSync(join(tmpdir(),'sp-cache-')):undefined;
  try {
    const phases=mode==='delta'?['save','append1','append100','append1000','restore']:
      mode==='interrupt'?['interrupt','resume','restore']:
      cache?['save','restore','restore','restore']:['cold','restart'];
    for(const phase of phases){
      if(mode!=='delta') latestSeq=total;
      else if(phase.startsWith('append')) latestSeq+=Number(phase.slice(6));
      const start=performance.now();
      const heap=process.execArgv.filter(arg=>/^--max-old-space-size=\d+$/.test(arg));
      const child=spawn(process.execPath,[...heap,process.argv[1],'reader',server.address().port,phase,latestSeq,first,salts,pageSize],{
        env:{LAB_PASSWORD:password,LAB_CACHE:cache,NODE_TLS_REJECT_UNAUTHORIZED:'1'},stdio:['ignore','inherit',phase==='interrupt'?'pipe':'inherit','ipc'],
      });
      if(phase==='interrupt') child.stderr.on('data',chunk=>{
        if(chunk.includes('"checkpoint":"bootstrap"')) child.kill('SIGKILL');
      });
      child.once('message',()=>{ latestSeq++; child.send('ok'); });
      const [code,signal]=await once(child,'exit');
      if(phase==='interrupt'){ assert.equal(signal,'SIGKILL'); continue; }
      if(code!==0){ process.exitCode=1; break; }
      if(phase==='restore') console.log(JSON.stringify({restoreProcessMs:Math.round(performance.now()-start)}));
      if(phase==='save'){
        const file=readdirSync(cache).find(name=>name.endsWith('.cache'));
        assert(file,'Checkpoint unavailable; check storage, size and permissions');
        console.log(JSON.stringify({checkpointBytes:statSync(join(cache,file)).size}));
      }
    }
  } finally { server.close(); if(cache) rmSync(cache,{recursive:true,force:true}); }
}
if(mode==='reader') await reader();
else if(['lab','checkpoint','interrupt','delta'].includes(mode)) await lab();
else throw Error('Expected lab|checkpoint|interrupt|delta [latestSeq tasks salts firstSeq pageSize cyclic|grouped|random]');
