import { expect, test } from 'vitest';
import { commands } from '../src/commands';
import { configAction, getTaskSettings } from '../src/settings';
import { apply, snapshot } from '../src/state';
import { fixture } from './examples';

test('remote sync patches preserve local settings and never reach task settings', () => {
  const base = snapshot.parse(fixture());
  const local = {syncProvider:null, isEnabled:false, isEncryptionEnabled:true, syncInterval:5000, isManualSyncOnly:true};
  const state = {...base, globalConfig:{...base.globalConfig, sync:local}};
  const op = {actionType:configAction, entityType:'GLOBAL_CONFIG', entityId:'sync', opType:'UPD'};
  const body = (sectionCfg:object) => ({actionPayload:{sectionKey:'sync', sectionCfg}, entityChanges:[]});
  const captureKey = {v:1, privateKeyPkcs8:'synthetic-private', publicKeySpki:'synthetic-public'};
  const payload = body({syncProvider:'SuperSync', isEnabled:true, isEncryptionEnabled:false,
    syncInterval:1, isManualSyncOnly:false, isCompressionEnabled:true, captureKey});
  const next = apply(state, op, payload);
  expect(next.globalConfig?.sync).toEqual({...local, isCompressionEnabled:true, captureKey});
  expect(getTaskSettings(next)).toEqual(getTaskSettings(base));
  expect(apply(next,op,body({captureKey:null})).globalConfig?.sync).toEqual({...local,isCompressionEnabled:true,captureKey:null});
  expect(local).not.toHaveProperty('captureKey');
  expect(()=>apply(base,op,payload)).toThrow('MISSING_SLICE');
  expect(()=>apply(state,{...op,entityId:'tasks'},payload)).toThrow('REFERENCE');
  for (const patch of [{}, {isEnabled:1}, {syncProvider:'unknown'}, {encryptKey:'secret'}, {superSync:{}}, {captureKey:{}}])
    expect(()=>apply(state,op,body(patch))).toThrow('DELTA');
});

test('settings use the pinned reducer and restrict output, target and write scope',()=>{
  const base=snapshot.parse(fixture());
  const prepare=(fields:object)=>commands.update_task_settings.prepare(base,{expectedSeq:1,...fields});
  const patch={defaultProjectId:'INBOX_PROJECT',isAutoMarkParentAsDone:true};
  const op=prepare(patch);
  const next=apply(base,op,op.payload);
  expect(getTaskSettings(next).tasks).toEqual({isMarkdownFormattingInNotesEnabled:true,...patch});
  expect(next.globalConfig?.tasks).toMatchObject({notesTemplate:'MUST_NOT_LEAK'});
  expect(getTaskSettings(base).tasks).toEqual({isMarkdownFormattingInNotesEnabled:true});
  expect(()=>prepare({})).toThrow('INVALID_PARAMS');
  expect(()=>prepare({isConfirmBeforeDelete:false})).toThrow('INVALID_PARAMS');
  expect(()=>prepare({isMarkdownFormattingInNotesEnabled:true})).toThrow('CONFLICT');
  expect(()=>prepare({defaultProjectId:'missing'})).toThrow('REFERENCE');
  expect(()=>apply(base,{...op,entityIds:['sync']},op.payload)).toThrow('REFERENCE');
  expect(()=>apply(base,op,{actionPayload:{sectionKey:'sync',sectionCfg:{}},entityChanges:[]})).toThrow('DELTA');
  expect(()=>apply(base,op,{actionPayload:{sectionKey:'tasks',sectionCfg:{unknown:true}},entityChanges:[]})).toThrow('DELTA');
});
