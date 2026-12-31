import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { reduce } from '../vendor/reducers.js';
import type { Change } from './commands';
import { requireValid, type apply, type State } from './state';

const edit = '[TimeTracking] Update Work Context Data';
const sync = '[TimeTracking] Sync sessions';
export const sessionTypes = [edit,sync];
const key = z.string().min(1).refine(k => !(k in Object.prototype) && k !== 'prototype');
const ctx = z.enum(['PROJECT','TAG']);
const day = z.iso.date();
const value = z.int().nonnegative().optional();
const data = z.strictObject({s:value,e:value,b:value,bt:value});
const groups = z.record(key,z.record(day,data));
export const tracking = z.strictObject({project:groups,tag:groups});
const patch = z.strictObject({ctx:z.strictObject({id:key,type:ctx}),date:day,updates:data});
const whole = z.strictObject({contextId:key,contextType:ctx,date:day,data});
const envelope = z.strictObject({actionPayload:z.union([patch,whole]),entityChanges:z.array(z.unknown()).max(1)});

function capture(entityId:string,changes:object) {
  return {entityType:'TIME_TRACKING',entityId,opType:'UPD',changes};
}

export function sessions(s:State, type:z.infer<typeof ctx>, id:string, from:string,to:string) {
  const kind = type === 'PROJECT' ? 'project' : 'tag';
  requireValid(s[kind].entities[id]?.id === id,'NOT_FOUND');
  const tiers = [['active',s.timeTracking],['young',s.archiveYoung?.timeTracking],['old',s.archiveOld?.timeTracking]] as const;
  return tiers.flatMap(([tier,raw]) => {
    const parsed = tracking.safeParse(raw);
    requireValid(parsed.success,'MISSING_SLICE');
    return Object.entries(parsed.data[kind][id] ?? {})
      .filter(([date])=>date >= from && date <= to)
      .map(([date,{s,e,b,bt}])=>({tier,date,startAt:s,endAt:e,breakCount:b,breakMs:bt}));
  }).sort((a,b)=>a.date.localeCompare(b.date));
}

export function updateSession(s:State, type:z.infer<typeof ctx>, id:string, date:string, updates:z.infer<typeof data>):Change {
  const days = sessions(s,type,id,date,date);
  requireValid(days.every(d=>d.tier==='active'),'UNSUPPORTED');
  const start = updates.s ?? days[0]?.startAt;
  const end = updates.e ?? days[0]?.endAt;
  requireValid(Object.keys(updates).length && (start === undefined || end === undefined ||
    (end >= start && (updates.bt ?? days[0]?.breakMs ?? 0) <= end-start)), 'RANGE');
  const entityId = `${type}:${id}:${date}`;
  requireValid(entityId.length <= 255 && !id.includes(':'),'REFERENCE');
  const actionPayload={ctx:{type,id},date,updates};
  return {entityType:'TIME_TRACKING',entityId,opType:'UPD',actionType:edit,
    payload:{actionPayload,entityChanges:[capture(entityId,actionPayload)]}};
}

export const applySession: typeof apply = (s,op,payload) => {
  const parsed = envelope.safeParse(payload);
  requireValid(parsed.success,'DELTA');
  const a = parsed.data.actionPayload;
  const manual = 'ctx' in a;
  const {type,id} = manual ? a.ctx : {type:a.contextType,id:a.contextId};
  const kind = type === 'PROJECT' ? 'project' : 'tag';
  requireValid(op.actionType === (manual ? edit : sync) && op.entityType === 'TIME_TRACKING' &&
    op.opType === 'UPD' && op.entityId === `${type}:${id}:${a.date}` &&
    (!op.entityIds || isDeepStrictEqual(op.entityIds,[op.entityId])) && s[kind].entities[id]?.id === id,'REFERENCE');
  // Deferred SP writes carry []; normal capture repeats exactly one context change.
  const changes=parsed.data.entityChanges;
  requireValid(!changes.length || isDeepStrictEqual(changes[0],capture(op.entityId,a)),'DELTA');
  const current = tracking.safeParse(s.timeTracking);
  requireValid(current.success,'MISSING_SLICE');
  const expected = manual ? {...current.data[kind][id]?.[a.date],...a.updates} : a.data;
  const {timeTracking} = reduce({...s,tasks:s.task,projects:s.project},{type:op.actionType,...a});
  requireValid(isDeepStrictEqual(timeTracking[kind][id]?.[a.date],expected),'REDUCER');
  return {...s,timeTracking};
};
