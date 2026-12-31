import { expect, test } from 'vitest';
import { commands } from '../src/commands';
import { getTaskSettings } from '../src/settings';
import { apply, snapshot } from '../src/state';
import { fixture } from './examples';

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
