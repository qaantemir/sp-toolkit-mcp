import { expect, test } from 'vitest';
import { apply, snapshot } from '../src/state';
import { commands } from '../src/commands';
import { menuRows } from '../src/menu';
import { fixture } from './examples';

test.each(['PROJECT','TAG'] as const)('nested %s folders preserve siblings and can only be removed empty',menuType=>{
  const item=menuType==='PROJECT'?'INBOX_PROJECT':'g';
  const id=crypto.randomUUID();
  const folderId=crypto.randomUUID();
  const base=snapshot.parse(fixture());
  let state=base;
  const make=(tool:keyof typeof commands,input:object)=>commands[tool].prepare(state,{expectedSeq:1,menuType,...input});
  const change=(tool:keyof typeof commands,input:object)=>{
    const op=make(tool,input);
    state=apply(state,op,op.payload);
  };
  change('create_menu_folder',{id:folderId,folderId:null,name:'Outer'});
  change('create_menu_folder',{id,folderId,name:'Nested'});
  expect(menuRows(base,menuType)).toEqual([]);
  expect(()=>make('create_menu_folder',{id,folderId,name:'Duplicate'})).toThrow('CONFLICT');
  expect(()=>make('move_menu_item',{id:item,folderId:'missing'})).toThrow('REFERENCE');
  expect(()=>make('move_menu_item',{id,folderId:id})).toThrow('REFERENCE');
  change('move_menu_item',{id:item,folderId:id});
  change('rename_menu_folder',{id,name:'Renamed'});
  expect(menuRows(state,menuType)).toEqual([
    {kind:'FOLDER',id:folderId,parentId:null,name:'Outer',isExpanded:true},
    {kind:'FOLDER',id,parentId:folderId,name:'Renamed',isExpanded:true},
    {kind:menuType,id:item,parentId:id},
  ]);
  expect(()=>make('delete_menu_folder',{id,name:'Renamed'})).toThrow('FORBIDDEN');
  change('move_menu_item',{id:item,folderId:null});
  expect(()=>make('delete_menu_folder',{id,name:'Nested'})).toThrow('CONFLICT');
  const op=make('delete_menu_folder',{id,name:'Renamed'});
  expect(()=>apply(state,{...op,entityIds:[folderId]},op.payload)).toThrow('REFERENCE');
  expect(()=>apply(state,op,{...op.payload,entityChanges:[{}]})).toThrow('DELTA');
  expect(()=>apply(state,{...op,opType:'UPD'},op.payload)).toThrow('REFERENCE');
  change('delete_menu_folder',{id,name:'Renamed'});
  change('delete_menu_folder',{id:folderId,name:'Outer'});
  expect(menuRows(state,menuType)).toEqual([{kind:menuType,id:item,parentId:null}]);
  expect(state.project).toEqual(base.project);
  expect(state.tag).toEqual(base.tag);
});
