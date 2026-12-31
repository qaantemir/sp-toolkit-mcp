import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import { reduce } from '../vendor/reducers.js';
import type { Change } from './commands';
import { requireValid, type apply, type State } from './state';

const key = z.string().min(1).max(255).refine(k => !(k in Object.prototype) && k !== 'prototype');
const node = z.strictObject({
  id:key, k:z.enum(['p','t','f']), name:z.string().optional(), isExpanded:z.boolean().optional(),
  projectId:key.optional(),tagId:key.optional(),
  get children(): z.ZodOptional<z.ZodArray<typeof node>> {return z.array(node).optional();},
});
type Node = z.infer<typeof node>;
export const menuType = z.enum(['PROJECT','TAG']);
type Menu = z.infer<typeof menuType>;
const kindOf = (type:Menu) => type === 'PROJECT' ? 'p' : 't';
const rename = '[MenuTree] Update Folder';
const remove = '[MenuTree] Delete Folder';
export const folderTypes = [rename,remove];
const folder = z.strictObject({folderId:key,treeType:z.enum(['p','t'])});
const renamed = folder.extend({name:z.string().min(1)});

export function menu(tree:unknown, kind:'p'|'t') {
  const parsed = z.array(node).safeParse(tree);
  requireValid(parsed.success,'UNSUPPORTED');
  const nodes = new Map<string,{node:Node, siblings:Node[], parentId:string|null}>();
  const visit = (siblings:Node[],parentId:string|null) => {
    for (const n of siblings) {
      requireValid(!nodes.has(n.id),'REFERENCE');
      nodes.set(n.id,{node:n,siblings,parentId});
      if (n.k === 'f') {
        requireValid(n.children && typeof n.name === 'string' && !n.tagId && !n.projectId,'UNSUPPORTED');
        visit(n.children,n.id);
      } else {
        requireValid(n.k === kind && !n.children && !n.name && n.isExpanded === undefined &&
          (kind === 'p' ? !n.tagId && (!n.projectId || n.projectId === n.id)
            : !n.projectId && (!n.tagId || n.tagId === n.id)), 'REFERENCE');
      }
    }
  };
  visit(parsed.data,null);
  return {tree:parsed.data,nodes};
}

export function readMenu(s:State, kind:'p'|'t') {
  const key = kind === 'p' ? 'projectTree' : 'tagTree';
  requireValid(s.menuTree && typeof s.menuTree === 'object' && key in s.menuTree,'MISSING_SLICE');
  return menu(Reflect.get(s.menuTree,key),kind);
}

export function menuRows(s:State, type:Menu) {
  const {nodes} = readMenu(s,kindOf(type));
  return Array.from(nodes.values(), ({node, parentId}) => ({
    id:node.id, parentId, kind:node.k==='f'?'FOLDER':type,
    ...(node.k==='f' && {name:node.name, isExpanded:node.isExpanded ?? true}),
  }));
}

function replaceTree(kind:'p'|'t',tree:Node[]):Change {
  return {
    actionType: kind==='p' ? '[MenuTree] Update Project Tree' : '[MenuTree] Update Tag Tree',
    entityId: kind==='p' ? 'projectTree' : 'tagTree', entityType:'MENU_TREE',opType:'UPD',
    payload:{actionPayload:{tree},entityChanges:[]},
  };
}

// SP persists both creation and placement as a full tree, not a folder create op.
export function placeInMenu(s:State, type:Menu, id:string, folderId:string|null, newName?:string):Change {
  const kind=kindOf(type);
  const {tree,nodes}=readMenu(s,kind);
  const target=folderId===null ? undefined : nodes.get(folderId)?.node;
  requireValid(folderId===null || target?.k==='f','REFERENCE');
  const old=nodes.get(id);
  let item:Node;
  if (newName!==undefined) {
    requireValid(!old && !s.project.entities[id] && !s.tag.entities[id],'CONFLICT');
    item={k:'f',id,name:newName,isExpanded:true,children:[]};
  } else {
    requireValid(!old || old.node.k===kind,'REFERENCE');
    requireValid(kind==='p' ? s.project.entities[id]?.id===id && !s.project.entities[id].isArchived
      : id!=='TODAY' && s.tag.entities[id]?.id===id,'REFERENCE');
    if (old) old.siblings.splice(old.siblings.indexOf(old.node),1);
    item=old?.node ?? {id,k:kind};
  }
  if (target) target.isExpanded=true;
  (target?.children ?? tree).push(item);
  return replaceTree(kind,tree);
}

export function changeFolder(s:State,type:Menu,id:string,name:string,deleting:boolean):Change {
  const treeType=kindOf(type);
  const current=readMenu(s,treeType).nodes.get(id)?.node;
  requireValid(current?.k==='f','REFERENCE');
  requireValid(deleting ? current.name===name : current.name!==name,'CONFLICT');
  if (deleting) requireValid(current.children?.length===0,'FORBIDDEN');
  return {actionType:deleting?remove:rename,entityType:'MENU_TREE',opType:deleting?'DEL':'UPD',entityId:id,
    payload:{actionPayload:{treeType,folderId:id,...(!deleting && {name})},entityChanges:[]}};
}

export const applyFolder:typeof apply=(s,op,payload)=>{
  const deleting=op.actionType===remove;
  const parsed=z.strictObject({actionPayload:deleting?folder:renamed,entityChanges:z.tuple([])}).safeParse(payload);
  requireValid(parsed.success && folderTypes.includes(op.actionType),'DELTA');
  const a=parsed.data.actionPayload;
  requireValid(op.entityType==='MENU_TREE' && op.opType===(deleting?'DEL':'UPD') &&
    op.entityId===a.folderId && (!op.entityIds || isDeepStrictEqual(op.entityIds,[a.folderId])),'REFERENCE');
  const {tree,nodes}=readMenu(s,a.treeType);
  const previous=nodes.get(a.folderId);
  requireValid(previous?.node.k==='f','REFERENCE');
  if ('name' in a) previous.node.name=a.name as string;
  else previous.siblings.splice(previous.siblings.indexOf(previous.node),1);
  const next=reduce({menuTree:s.menuTree},{type:op.actionType,...a});
  const key=a.treeType==='p'?'projectTree':'tagTree';
  requireValid(s.menuTree && typeof s.menuTree==='object','MISSING_SLICE');
  requireValid(isDeepStrictEqual(next.menuTree,{...s.menuTree,[key]:tree}),'REDUCER');
  return {...s,menuTree:next.menuTree};
};

export function reorderMenu(s:State,kind:'p'|'t',ids:string[]):Change {
  const {tree,nodes} = readMenu(s,kind);
  const projects = kind === 'p';
  const selected = new Set(ids);
  requireValid(ids.length >= (projects ? 1 : 2) && selected.size === ids.length,'REFERENCE');
  const siblings = nodes.get(ids[0])?.siblings ?? tree;
  const ordered = ids.map(id => {
    const ref = nodes.get(id);
    requireValid(ref ? ref.node.k === kind && ref.siblings === siblings : projects && siblings === tree,
      'REFERENCE');
    requireValid(projects ? s.project.entities[id]?.id === id && !s.project.entities[id].isArchived
      : id !== 'TODAY' && s.tag.entities[id]?.id === id,'REFERENCE');
    return ref?.node ?? { k:kind,id };
  });
  let index = 0;
  for (const [i,n] of siblings.entries()) if (selected.has(n.id)) siblings[i] = ordered[index++];
  siblings.push(...ordered.slice(index));
  return replaceTree(kind,tree);
}
