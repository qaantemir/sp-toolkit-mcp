import { z } from 'zod';
import { reduce } from '../vendor/reducers.js';
import { requireValid, type apply, type State } from './state';
import type { Change } from './commands';

export const configAction = '[Global Config] Update Global Config Section';
const flag = z.boolean();
const project = z.union([z.string().min(1).max(255), z.literal(false), z.null()]);
export const taskSettings = {
  defaultProjectId: project.optional(),
  isMarkdownFormattingInNotesEnabled: flag.optional(),
  isAutoAddWorkedOnToToday: flag.optional(),
  isAutoMarkParentAsDone: flag.optional(),
  priorityIconPreset: z.enum(['chevrons','numbers']).optional(),
};
const tasks = z.strictObject({
  ...taskSettings,
  isConfirmBeforeDelete: flag.optional(),
  isTrayShowCurrent: flag.optional(),
  notesTemplate: z.string().optional(),
});
const misc = z.strictObject({
  startOfNextDay: z.int().min(0).max(23),
  startOfNextDayTime: z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/),
  isConfirmBeforeExit: flag,
  isConfirmBeforeExitWithoutFinishDay: flag,
  isMinimizeToTray: flag,
  isDisableAnimations: flag,
}).partial();
// SyncConfig as persisted by SP, excluding provider forms and their credentials.
const sync = z.strictObject({
  isEnabled: flag,
  isEncryptionEnabled: flag,
  isCompressionEnabled: flag,
  isUseSplitSyncFiles: flag,
  syncProvider: z.enum(['Dropbox','OneDrive','WebDAV','LocalFile','SuperSync','Nextcloud']).nullable(),
  syncInterval: z.number(),
  isManualSyncOnly: flag,
  captureKey: z.strictObject({
    v: z.number(), privateKeyPkcs8: z.string(), publicKeySpki: z.string(),
  }).nullable(),
}).partial().refine(value => Object.keys(value).length > 0);
const action = z.discriminatedUnion('sectionKey', [
  z.strictObject({sectionKey:z.literal('tasks'),sectionCfg:tasks,isSkipSnack:flag.optional()}),
  z.strictObject({sectionKey:z.literal('misc'),sectionCfg:misc,isSkipSnack:flag.optional()}),
  z.strictObject({sectionKey:z.literal('sync'),sectionCfg:sync,isSkipSnack:flag.optional()}),
]);
const envelope = z.strictObject({actionPayload:action,entityChanges:z.tuple([])});

export function getTaskSettings(s: State) {
  requireValid(s.globalConfig?.misc,'MISSING_SLICE');
  // Never expose arbitrary config, templates, sync credentials or integrations.
  const parsed = z.object({
    misc:z.object({startOfNextDay:misc.shape.startOfNextDay,startOfNextDayTime:misc.shape.startOfNextDayTime}),
    tasks:z.object(taskSettings).optional(),
  }).safeParse(s.globalConfig);
  requireValid(parsed.success,'SNAPSHOT');
  return parsed.data;
}

export function updateTaskSettings(s:State, sectionCfg:z.infer<typeof tasks>):Change {
  const existing=getTaskSettings(s).tasks;
  requireValid(existing,'MISSING_SLICE');
  requireValid(Object.keys(sectionCfg).length,'INVALID_PARAMS');
  const id=sectionCfg.defaultProjectId;
  if (typeof id==='string') {
    const p=s.project.entities[id];
    requireValid(p?.id===id && !p.isArchived && !p.isDone,'REFERENCE');
  }
  requireValid(Object.entries(sectionCfg).some(([k,v])=>Reflect.get(existing,k)!==v),'CONFLICT');
  return {actionType:configAction,entityType:'GLOBAL_CONFIG',entityId:'tasks',opType:'UPD',
    payload:{actionPayload:{sectionKey:'tasks',sectionCfg},entityChanges:[]}};
}

export function reduceSettings(config:State['globalConfig'], input:unknown) {
  const parsed=action.safeParse(input);
  requireValid(parsed.success && Object.keys(parsed.data.sectionCfg).length,'DELTA');
  requireValid(config?.misc,'MISSING_SLICE');
  const section=config[parsed.data.sectionKey];
  requireValid(section===undefined || (section && typeof section==='object' && !Array.isArray(section)), 'SNAPSHOT');
  // MCP never emits sync settings. Remote replay must preserve this device's local-only keys.
  const remoteSync = parsed.data.sectionKey === 'sync';
  if (remoteSync) requireValid(section !== undefined, 'MISSING_SLICE');
  const result=reduce({globalConfig:config},{type:configAction,...parsed.data,
    ...(remoteSync && {meta:{isRemote:true,isApplyingFromOtherClient:true}})});
  requireValid(result.globalConfig!==config,'REDUCER');
  return result.globalConfig as NonNullable<State['globalConfig']>;
}

export const applySettings:typeof apply=(s,op,payload)=>{
  const parsed=envelope.safeParse(payload);
  requireValid(parsed.success,'DELTA');
  const a=parsed.data.actionPayload;
  requireValid(op.actionType===configAction && op.entityType==='GLOBAL_CONFIG' && op.opType==='UPD' &&
    op.entityId===a.sectionKey && (!op.entityIds || (op.entityIds.length===1 && op.entityIds[0]===op.entityId)), 'REFERENCE');
  return {...s,globalConfig:reduceSettings(s.globalConfig,a)};
};
