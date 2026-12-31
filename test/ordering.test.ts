import { expect, test } from 'vitest';
import { apply, snapshot, validate } from '../src/state';
import {
  applyOrdering,
  reorderNotes,
  reorderTasks,
  reorderProjects,
  reorderTags,
  setNotePinned,
} from '../src/ordering';
import { fixture } from './examples';
import { commands } from '../src/commands';

const p = 'INBOX_PROJECT';
test('a Today-only note stays pinned when moved; a lock blocks editing until explicitly cleared',()=>{
  let s=snapshot.parse(fixture());
  const change=(name:'create_note'|'update_note'|'move_note'|'unpin_note'|'delete_note',args:object)=>{
    const op=commands[name].prepare(s,{expectedSeq:1,...args});
    s=apply(s,op,op.payload);
    validate(s);
    return op.entityId;
  };
  const id=change('create_note',{projectId:null,content:'Today'});
  expect(s.note?.todayOrder).toEqual([id]);
  expect(()=>change('unpin_note',{id})).toThrow('REFERENCE');
  change('update_note',{id,isLock:true});
  expect(()=>change('update_note',{id,content:'Changed',isLock:false})).toThrow('FORBIDDEN');
  expect(()=>change('delete_note',{id})).toThrow('REFERENCE');
  change('update_note',{id,isLock:false});
  change('move_note',{id,targetProjectId:p});
  expect(s.project.entities[p].noteIds).toEqual(['n',id]);
  expect(s.note?.todayOrder).toEqual([id]);
  change('unpin_note',{id});
  change('delete_note',{id});
  expect(s.note?.todayOrder).toEqual([]);
  expect(s.project.entities[p].noteIds).toEqual(['n']);
  s.note!.todayOrder.push('missing');
  expect(()=>validate(s)).toThrow('REFERENCE');
});
test('project order uses an anchor and refuses a backlog or cross-project target', () => {
  const s = structuredClone(state);
  expect(() => reorderTasks(s, 't', 'b')).toThrow('REFERENCE');
  const project = s.project.entities[p];
  project.backlogTaskIds = [];
  project.taskIds = ['t', 'b'];
  const op = reorderTasks(s, 't', 'b');
  expect(apply(s, op, op.payload).project.entities[p].taskIds).toEqual(['b', 't']);
  expect(() => apply(s, { ...op, entityId: 'q' }, op.payload)).toThrow('REFERENCE');
  for (const id of ['t','b']) {
    s.section = {ids:['section'], entities:{section:{id:'section',title:'Focus',contextType:'PROJECT',contextId:p,taskIds:[id]}}};
    expect(()=>reorderTasks(s,'t','b')).toThrow('REFERENCE');
  }
});
const base = fixture();
const state = snapshot.parse({
  ...base,
  project: {
    ids: [p, 'q'],
    entities: {
      [p]: { ...base.project.entities[p], noteIds: ['n', 'm'] },
      q: { id: 'q', title: 'Q', taskIds: [], backlogTaskIds: [], noteIds: [] },
    },
  },
  note: {
    ids: ['n', 'm'],
    entities: Object.fromEntries(
      ['n', 'm'].map((id) => [id, { id, content: id, projectId: p, isPinnedToToday: true }]),
    ),
    todayOrder: ['m', 'n'],
  },
  menuTree: {
    projectTree: [
      { k: 'p', id: p },
      { k: 'p', id: 'q' },
    ],
    tagTree: [{ k: 't', id: 'g' }],
  },
});

test('flat menu orders preserve membership and reject malformed folders', () => {
  const op = reorderProjects(state, ['q', p]);
  const next = apply(state, op, op.payload);
  expect(next.menuTree).toMatchObject({
    projectTree: [
      { k: 'p', id: 'q' },
      { k: 'p', id: p },
    ],
  });
  expect(() => reorderProjects(state, ['q', 'q'])).toThrow();
  expect(() =>
    reorderProjects({ ...state, menuTree: { projectTree: [{ k: 'f', id: 'folder' }] } }, [
      'folder',
    ]),
  ).toThrow();
  expect(() => reorderTags(state, ['other'])).toThrow();
});

test('nested menu orders keep folder identity, expansion, outsiders and parent boundaries', () => {
  const projectTree = [{k:'f', id:'group', name:'Name', isExpanded:true,children:[
    {k:'p', id:p},{k:'f',id:'nested',name:'Inside',children:[]},{k:'p',id:'q'},
  ]}];
  const s = {...state,menuTree:{projectTree}};
  const op = reorderProjects(s,['q',p]);
  const result = apply(s,op,op.payload);
  expect(result.menuTree).toEqual({projectTree:[{...projectTree[0],children:[
    {k:'p',id:'q'},projectTree[0].children[1],{k:'p',id:p},
  ]}]});
  expect(projectTree[0].children[0].id).toBe(p);
  const outer = projectTree[0].children.pop()!;
  expect(() => reorderProjects({...s,menuTree:{projectTree:[...projectTree,outer]}},['q',p])).toThrow('REFERENCE');
  expect(() => apply(s,op,{actionPayload:{tree:[outer,outer]},entityChanges:[]})).toThrow('REFERENCE');
});

test('project and Today orders are independent, with exact bulk metadata', () => {
  const op = reorderNotes(state, p, ['m', 'n']);
  const next = applyOrdering(state, op, op.payload);
  expect(next.project.entities[p].noteIds).toEqual(['m', 'n']);
  const today = reorderNotes(next, null, ['n', 'm']);
  const result = applyOrdering(next, today, today.payload);
  expect(result.note?.todayOrder).toEqual(['n', 'm']);
  expect(result.project).toEqual(next.project);
  expect(state.project.entities[p].noteIds).toEqual(['n', 'm']);
  validate(result);
  expect(() => reorderNotes(state, p, ['m'])).toThrow();
  expect(() => applyOrdering(state, { ...op, entityIds: ['m'] }, op.payload)).toThrow();
  expect(() => applyOrdering(state, op, { ...op.payload, entityChanges: [{}] })).toThrow();
});

test('pin prepends once; stale order does not resurrect an unpinned note', () => {
  const stale = reorderNotes(state, null, ['n', 'm']);
  const off = setNotePinned(state, 'n', false);
  const next = applyOrdering(state, off, off.payload);
  expect(next.note?.todayOrder).toEqual(['m']);
  expect(applyOrdering(next, stale, stale.payload).note).toEqual(next.note);
  const on = setNotePinned(next, 'n', true);
  const pinned = applyOrdering(next, on, on.payload);
  expect(pinned.note?.todayOrder).toEqual(['n', 'm']);
  expect(applyOrdering(pinned, on, on.payload).note).toEqual(pinned.note);
  expect(() => setNotePinned(pinned, 'n', true)).toThrow();
  expect(() =>
    setNotePinned(
      {
        ...state,
        note: {
          ...state.note!,
          entities: { ...state.note!.entities, n: { ...state.note!.entities.n, projectId: null } },
        },
      },
      'n',
      false,
    ),
  ).toThrow();
});
