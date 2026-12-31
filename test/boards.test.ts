import { expect, test } from 'vitest';
import {
  applyBoard,
  boardRows,
  createBoard,
  deleteBoard,
  renameBoard,
  renameBoardPanel,
  reorderBoards,
} from '../src/boards';
import { apply, snapshot, validate, type State } from '../src/state';
import { boardCycle } from './boards.mjs';
import { fixture } from './examples';

const panel = {
  id: 'todo',
  title: 'To do',
  taskIds: ['t', 'b'],
  taskDoneState: 3,
  scheduledState: 1,
  includedTagIds: ['g'],
  excludedTagIds: [],
  projectIds: ['INBOX_PROJECT'],
  isParentTasksOnly: false,
};
const existing = { id: 'other', title: 'Existing', cols: 2, panels: [panel] };
const initial = snapshot.parse({
  ...fixture(),
  boards: { boardCfgs: [existing], private: 'MUST_NOT_LEAK' },
});

function replay(s: State, actionType: string, entityId: string, actionPayload: object) {
  return apply(
    s,
    { actionType, entityType: 'BOARD', entityId, entityIds: [entityId], opType: 'UPD' },
    { actionPayload, entityChanges: [] },
  );
}

test('Update Panel Cfg is a validated no-op at 6104ba7, even with a different title and order', () => {
  const action = '[Boards] Update Panel Cfg';
  const panelCfg = { ...panel, title: 'Ignored', taskIds: ['b', 't'], includedTagIds: [] };
  const before = structuredClone(initial);
  const after = replay(initial, action, panel.id, { panelCfg });
  expect(after).toStrictEqual(before);
  expect(after.boards).toBe(initial.boards);
  const { projectIds: _projects, ...legacy } = panel;
  const old = replay(after, action, panel.id, { panelCfg: { ...legacy, sortByDue: 'asc' } });
  expect(old).toStrictEqual(before);
  const ordered = replay(after, '[Boards] Update Panel Cfg TaskIds', panel.id, {
    panelId: panel.id,
    taskIds: ['b', 't'],
  });
  expect(ordered.boards).toMatchObject({
    boardCfgs: [{ panels: [{ title: 'To do', taskIds: ['b', 't'] }] }],
  });
});

test('Update Panel Cfg requires the exact panel, metadata, shape and resolvable references', () => {
  const actionType = '[Boards] Update Panel Cfg';
  const op = { actionType, entityType: 'BOARD', opType: 'UPD', entityId: panel.id };
  const payload = { actionPayload: { panelCfg: panel }, entityChanges: [] };
  for (const meta of [
    { entityType: 'TASK' },
    { opType: 'MOV' },
    { actionType: '[Boards] Update Panel Cfg TaskIds' },
  ])
    expect(() => apply(initial, { ...op, ...meta }, payload)).toThrow('UNSUPPORTED');
  for (const meta of [{ entityId: existing.id }, { entityIds: [panel.id, 'other'] }])
    expect(() => apply(initial, { ...op, ...meta }, payload)).toThrow('REFERENCE');
  for (const patch of [
    { id: 'missing' },
    { id: existing.id },
    { taskIds: ['missing'] },
    { includedTagIds: ['missing'] },
    { excludedTagIds: ['missing'] },
    { projectIds: ['missing'] },
  ]) {
    const panelCfg = { ...panel, ...patch };
    expect(() => replay(initial, actionType, panelCfg.id, { panelCfg })).toThrow('REFERENCE');
  }
  for (const patch of [
    { id: '__proto__' },
    { taskIds: ['t', 't'] },
    { projectIds: ['', 'INBOX_PROJECT'] },
    { scheduledState: 4 },
    { sortByDue: true },
    { title: null },
    { unknown: true },
  ])
    expect(() => replay(initial, actionType, panel.id, { panelCfg: { ...panel, ...patch } })).toThrow(
      'DELTA',
    );
  expect(() => apply(initial, op, { ...payload, entityChanges: [{}] })).toThrow('DELTA');
  expect(() => replay(initial, actionType, panel.id, { panelCfg: panel, id: panel.id })).toThrow(
    'DELTA',
  );
});

test('create, rename and confirm deletion of one task board without modifying tasks or other views', () => {
  const add = createBoard(initial, 'Work');
  const id = add.entityId;
  expect(add).toMatchObject({
    actionType: '[Boards] Add Board',
    entityType: 'BOARD',
    opType: 'CRT',
    payload: {
      actionPayload: {
        board: {
          id,
          cols: 2,
          panels: [
            { taskDoneState: 3, taskIds: [], projectIds: [''] },
            { taskDoneState: 2, taskIds: [], projectIds: [''] },
          ],
        },
      },
      entityChanges: [],
    },
  });
  const created = applyBoard(initial, add, add.payload);
  const edit = renameBoard(created, id, 'Later');
  expect(edit.payload.actionPayload).toEqual({ id, updates: { title: 'Later' } });
  const changed = applyBoard(created, { ...edit, entityIds: [id] }, edit.payload);
  expect(boardRows(changed)).toEqual([
    { id: 'other', title: 'Existing', cols: 2, panelCount: 1 },
    { id, title: 'Later', cols: 2, panelCount: 2 },
  ]);
  expect(boardRows(created)[1].title).toBe('Work');
  expect(changed.task).toBe(initial.task);
  validate(changed);
  const del = deleteBoard(changed, id, 'Later');
  expect(del.payload).toEqual({ actionPayload: { id }, entityChanges: [] });
  expect(applyBoard(changed, del, del.payload)).toEqual(initial);
  expect(() => applyBoard(created, add, add.payload)).toThrow('REFERENCE');
  expect(() => applyBoard(initial, del, del.payload)).toThrow('REFERENCE');
});

test('reject invalid, unowned, stale, customized and start-page writes', () => {
  const add = createBoard(initial, 'Work');
  const id = add.entityId;
  const s = applyBoard(initial, add, add.payload);
  expect(() => createBoard(s, ' ')).toThrow('INVALID_PARAMS');
  expect(() => renameBoard(s, id, 'a'.repeat(501))).toThrow('INVALID_PARAMS');
  expect(() => renameBoard(s, id, 'Work')).toThrow('CONFLICT');
  expect(() => deleteBoard(s, id, 'Other')).toThrow('CONFLICT');
  expect(() => deleteBoard(s, 'missing', 'Work')).toThrow('NOT_FOUND');
  expect(() => renameBoard(s, 'other', 'Changed')).toThrow('UNSUPPORTED');
  expect(() => deleteBoard(s, 'other', 'Existing')).toThrow('UNSUPPORTED');
  const home = { ...s, globalConfig: { misc: { defaultStartPage: `view:${id}` } } };
  expect(() => deleteBoard(home, id, 'Work')).toThrow('REFERENCE');
  const customized = replay(s, '[Boards] Update Board', id, {
    id,
    updates: { cols: 1, boardCols: 2 },
  });
  expect(() => deleteBoard(customized, id, 'Work')).toThrow('UNSUPPORTED');
});

test('panel headings use the board editor payload, preserving both panels and manual order', () => {
  const add = createBoard(initial, 'Work');
  const id = add.entityId;
  const created = apply(initial, add, add.payload);
  const todo = `${id}-TO_DO`;
  const done = `${id}-DONE`;
  const ordered = replay(created, '[Boards] Update Panel Cfg TaskIds', todo, {
    panelId: todo,
    taskIds: ['b', 't'],
  });
  const edit = renameBoardPanel(ordered, id, done, 'Shipped');
  expect(edit).toMatchObject({
    entityId: id,
    entityType: 'BOARD',
    opType: 'UPD',
    actionType: '[Boards] Update Board',
    payload: {
      actionPayload: {
        id,
        updates: {
          panels: [
            { id: todo, title: 'F.BOARDS.DEFAULT.TO_DO', taskIds: ['b', 't'] },
            { id: done, title: 'Shipped', taskIds: [] },
          ],
        },
      },
      entityChanges: [],
    },
  });
  const changed = apply(ordered, edit, edit.payload);
  const again = renameBoardPanel(changed, id, todo, 'Queue');
  const renamed = apply(changed, again, again.payload);
  expect(boardRows(renamed, true)[1].panels).toEqual([
    { id: todo, title: 'Queue' },
    { id: done, title: 'Shipped' },
  ]);
  expect(boardRows(ordered, true)[1].panels?.[1].title).toBe('F.BOARDS.DEFAULT.DONE');
  expect(renamed.task).toBe(initial.task);
  expect(renamed.boards).toMatchObject({
    boardCfgs: [existing, { panels: [{ taskIds: ['b', 't'] }, { taskIds: [] }] }],
  });
});

test('panel edits reject cross-board IDs and custom data; restoring a heading restores deletability', () => {
  const add = createBoard(initial, 'Work');
  const id = add.entityId;
  const s = apply(initial, add, add.payload);
  const todo = `${id}-TO_DO`;
  const original = 'F.BOARDS.DEFAULT.TO_DO';
  expect(() => renameBoardPanel(s, id, panel.id, 'Queue')).toThrow('REFERENCE');
  expect(() => renameBoardPanel(s, 'missing', todo, 'Queue')).toThrow('NOT_FOUND');
  expect(() => renameBoardPanel(s, existing.id, panel.id, 'Queue')).toThrow('UNSUPPORTED');
  expect(() => renameBoardPanel(s, id, todo, original)).toThrow('CONFLICT');
  for (const title of ['', ' title ', 'a'.repeat(501)])
    expect(() => renameBoardPanel(s, id, todo, title)).toThrow('INVALID_PARAMS');
  const edit = renameBoardPanel(s, id, todo, 'Queue');
  const changed = apply(s, edit, edit.payload);
  expect(() => deleteBoard(changed, id, 'Work')).toThrow('UNSUPPORTED');
  const restore = renameBoardPanel(changed, id, todo, original);
  expect(apply(changed, restore, restore.payload)).toStrictEqual(s);
  const custom = replay(s, '[Boards] Update Board', id, { id, updates: { cols: 1 } });
  expect(() => renameBoardPanel(custom, id, todo, 'Queue')).toThrow('UNSUPPORTED');
  const privateState = structuredClone(s);
  const { boardCfgs } = privateState.boards as { boardCfgs: { panels: object[] }[] };
  Object.assign(boardCfgs[1].panels[1], { private: 'MUST_NOT_LEAK' });
  expect(boardRows(privateState, true)[0].panels).toEqual([{ id: panel.id, title: panel.title }]);
  expect(JSON.stringify(boardRows(privateState, true))).not.toContain('MUST_NOT_LEAK');
  expect(() => renameBoardPanel(privateState, id, todo, 'Queue')).toThrow('UNSUPPORTED');
});

test('outgoing sort requires a changed, complete permutation and declares it in both places', () => {
  const x = { id: 'x', title: 'X', cols: 1, panels: [] };
  const y = { ...x, id: 'y', custom: true };
  const s = { ...initial, boards: { boardCfgs: [existing, x, y] } };
  const ids = ['other', 'y', 'x'];
  const op = reorderBoards(s, ids);
  expect(op).toStrictEqual({
    actionType: '[Boards] Sort Boards',
    entityType: 'BOARD',
    entityId: ids[0],
    entityIds: ids,
    opType: 'MOV',
    payload: { actionPayload: { ids }, entityChanges: [] },
  });
  const sorted = apply(s, op, op.payload);
  expect(sorted).toStrictEqual({ ...s, boards: { boardCfgs: [existing, y, x] } });
  expect(s.boards.boardCfgs).toEqual([existing, x, y]);
  expect(() => reorderBoards(sorted, ids)).toThrow('CONFLICT');
  const tooMany = Array.from({ length: 1001 }, (_, i) => `${i}`);
  for (const bad of [[], ['x'], ['x', 'x'], ['x', ' '], tooMany])
    expect(() => reorderBoards(s, bad)).toThrow('INVALID_PARAMS');
  for (const bad of [['x', 'y'], ['x', 'y', 'missing'], ['y', 'x', panel.id], [...ids, 'z']])
    expect(() => reorderBoards(s, bad)).toThrow('REFERENCE');
  for (const meta of [{ entityId: 'x' }, { entityIds: undefined }, { entityIds: ['x', 'y'] }])
    expect(() => apply(s, { ...op, ...meta }, op.payload)).toThrow('REFERENCE');
});

test('SP panel orders use the panel ID and survive a stale board editor save (#11388)', () => {
  const reorder = (s: State) =>
    replay(s, '[Boards] Update Panel Cfg TaskIds', panel.id, {
      panelId: panel.id,
      taskIds: ['b', 't'],
    });
  const edit = (s: State) =>
    replay(s, '[Boards] Update Board', existing.id, {
      id: existing.id,
      updates: { panels: [{ ...panel, title: 'New heading' }] },
    });
  expect(edit(reorder(initial))).toEqual(reorder(edit(initial)));
  expect(edit(reorder(initial)).boards).toEqual({
    boardCfgs: [{ ...existing, panels: [{ ...panel, title: 'New heading', taskIds: ['b', 't'] }] }],
    private: 'MUST_NOT_LEAK',
  });
  expect(() =>
    replay(initial, '[Boards] Update Panel Cfg TaskIds', existing.id, {
      panelId: panel.id,
      taskIds: [],
    }),
  ).toThrow('REFERENCE');
  expect(() =>
    replay(initial, '[Boards] Update Panel Cfg TaskIds', 'missing', {
      panelId: 'missing',
      taskIds: [],
    }),
  ).toThrow('REFERENCE');
});

test('SP board sort validates the bulk declaration and retains unlisted boards at the tail', () => {
  const rows = [
    existing,
    { ...existing, id: 'x', panels: [] },
    { ...existing, id: 'y', panels: [] },
  ];
  const s = { ...initial, boards: { boardCfgs: rows } };
  const op = {
    actionType: '[Boards] Sort Boards',
    opType: 'MOV',
    entityType: 'BOARD',
    entityId: 'y',
    entityIds: ['y', 'x'],
  };
  const payload = { actionPayload: { ids: ['y', 'x'] }, entityChanges: [] };
  expect(boardRows(applyBoard(s, op, payload)).map((b) => b.id)).toEqual(['y', 'x', 'other']);
  expect(() => applyBoard(s, { ...op, entityIds: ['x', 'y'] }, payload)).toThrow('REFERENCE');
  expect(() => applyBoard(s, op, { ...payload, actionPayload: { ids: ['y', 'y'] } })).toThrow(
    'DELTA',
  );
});

test('preserve stored ordering hints after task removal, reject newly dangling panel references', () => {
  const stale = { ...panel, taskIds: ['gone'] };
  const s = { ...initial, boards: { boardCfgs: [{ ...existing, panels: [stale] }] } };
  const order = (taskIds: string[]) =>
    replay(s, '[Boards] Update Panel Cfg TaskIds', panel.id, {
      panelId: panel.id,
      taskIds,
    });
  expect(order(['gone', 't']).boards).toMatchObject({
    boardCfgs: [{ panels: [{ taskIds: ['gone', 't'] }] }],
  });
  expect(() => order(['unseen'])).toThrow('REFERENCE');
  for (const change of [
    { projectIds: ['unknown'] },
    { includedTagIds: ['unknown'] },
    { taskIds: ['unknown'] },
  ]) {
    const newPanel = { ...panel, id: 'new', ...change };
    expect(() =>
      replay(s, '[Boards] Update Board', existing.id, {
        id: existing.id,
        updates: { panels: [stale, newPanel] },
      }),
    ).toThrow('REFERENCE');
  }
});

test('reject missing or malformed slices and collisions across the shared board/panel namespace', () => {
  expect(() => boardRows({ ...initial, boards: undefined })).toThrow('MISSING_SLICE');
  for (const boards of [null, {}, { boardCfgs: [{ ...existing, panels: [{}] }] }])
    expect(() => createBoard({ ...initial, boards }, 'Work')).toThrow('SNAPSHOT');
  for (const other of [
    existing,
    { ...existing, id: 'second' },
    { ...existing, id: panel.id, panels: [] },
  ])
    expect(() => boardRows({ ...initial, boards: { boardCfgs: [existing, other] } })).toThrow(
      'REFERENCE',
    );
});

test('reject mismatched operation metadata, side changes and unrecognized payload fields', () => {
  const add = createBoard(initial, 'Work');
  for (const override of [
    { entityType: 'TAG' },
    { opType: 'DEL' },
    { actionType: '[Boards] Remove Board' },
  ])
    expect(() => applyBoard(initial, { ...add, ...override }, add.payload)).toThrow('UNSUPPORTED');
  for (const override of [{ entityId: 'other' }, { entityIds: [add.entityId, 'other'] }])
    expect(() => applyBoard(initial, { ...add, ...override }, add.payload)).toThrow('REFERENCE');
  expect(() => applyBoard(initial, add, { ...add.payload, entityChanges: [{}] })).toThrow('DELTA');
  for (const updates of [
    {},
    { id: 'other' },
    { cols: 0 },
    { panels: [{ ...panel, unknown: true }] },
  ])
    expect(() =>
      replay(initial, '[Boards] Update Board', existing.id, { id: existing.id, updates }),
    ).toThrow('DELTA');
  expect(() =>
    replay(initial, '[Boards] Update Panel Cfg', panel.id, { panelCfg: { id: panel.id } }),
  ).toThrow('DELTA');
});

test('SDK cycle requires a complete baseline with two free slots and an unused run marker', async () => {
  const unexpected = async () => {
    throw Error('UNEXPECTED_WRITE');
  };
  const reads = [
    { items: [], total: 1 },
    { items: [{ title: 'synthetic board second' }], total: 1 },
    { items: Array.from({ length: 99 }, (_, i) => ({ title: `View ${i}` })), total: 99 },
  ];
  for (const result of reads) {
    const cycle = boardCycle({
      run: 'synthetic',
      read: async () => result,
      write: unexpected,
      reorder: unexpected,
    });
    await expect(cycle).rejects.toThrow(result.total !== result.items.length ? 'SCOPE' : 'OCCUPIED');
  }
});

test('SDK cycle swaps only its two new boards, restores headings and fails closed on peer edits', async () => {
  for (const mode of ['legacy', 'normal', 'rejected', 'peer', 'receipt', 'cleanup']) {
    let s = initial;
    const created: string[] = [];
    const deleted: string[] = [];
    const headings: string[] = [];
    const reorder = async (ids: string[]) => {
      expect(ids).toEqual([existing.id, created[1], created[0]]);
      if (mode === 'rejected') throw Error('REJECTED');
      const op = reorderBoards(s, ids);
      s = apply(s, op, op.payload);
      if (mode === 'peer') {
        const peer = renameBoardPanel(s, created[0], `${created[0]}-TO_DO`, 'Peer');
        s = apply(s, peer, peer.payload);
      }
      return op.entityId;
    };
    const cycle = boardCycle({
      run: 'synthetic',
      reorder: mode === 'legacy' ? undefined : reorder,
      read: async (name: string, args: { includePanels?: boolean }) => {
        expect(name).toBe('list_boards');
        const items = boardRows(s, args.includePanels);
        return { items, total: items.length };
      },
      write: async (name: string, { id, panelId, title }: Record<string, string>) => {
        const op = {
          create_board: () => createBoard(s, title),
          rename_board: () => renameBoard(s, id, title),
          rename_board_panel: () => renameBoardPanel(s, id, panelId, title),
          delete_board: () => deleteBoard(s, id, title),
        }[name]!();
        if (name === 'create_board') {
          created.push(op.entityId);
          if (mode === 'receipt') return existing.id;
        } else expect(created).toContain(id);
        if (name === 'rename_board_panel') headings.push(title);
        if (name === 'delete_board') {
          deleted.push(id);
          if (mode === 'cleanup') return id;
        }
        s = apply(s, op, op.payload);
        return op.entityId;
      },
    });
    if (mode === 'receipt' || mode === 'peer') {
      await expect(cycle).rejects.toThrow('OWNER');
      expect(deleted).toEqual([]);
    } else if (mode === 'cleanup') {
      await expect(cycle).rejects.toThrow('CLEANUP');
      expect(deleted).toHaveLength(1);
    } else {
      if (mode === 'rejected') await expect(cycle).rejects.toThrow('REJECTED');
      else await cycle;
      expect(created).toHaveLength(mode === 'legacy' ? 1 : 2);
      expect(headings).toEqual(['synthetic ready','F.BOARDS.DEFAULT.TO_DO']);
      expect(deleted.sort()).toEqual(created.sort());
      expect(s).toStrictEqual(initial);
    }
  }
});
