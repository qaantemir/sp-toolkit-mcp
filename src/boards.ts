import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { reduce } from '../vendor/reducers.js';
import type { Change } from './commands';
import { requireValid, type apply, type State } from './state';

const add = '[Boards] Add Board';
const update = '[Boards] Update Board';
const remove = '[Boards] Remove Board';
const sort = '[Boards] Sort Boards';
const order = '[Boards] Update Panel Cfg TaskIds';
const panelUpdate = '[Boards] Update Panel Cfg';
export const boardTypes: string[] = [add, update, remove, sort, order, panelUpdate];

const id = z
  .string()
  .min(1)
  .max(255)
  .refine((k) => k === k.trim() && !(k in Object.prototype) && k !== 'prototype');
const ids = z.array(id).refine((a) => new Set(a).size === a.length);
const sortIds = ids.max(1000);
export const boardOrder = sortIds.min(2);
const filter = z.literal([1, 2, 3]);
const match = z.enum(['all', 'any']).optional();
const rule = z.string().min(1).optional();
const panel = z.strictObject({
  id,
  title: z.string(),
  taskIds: ids,
  includedTagIds: ids,
  excludedTagIds: ids,
  includedTagsMatch: match,
  excludedTagsMatch: match,
  projectIds: z.union([z.tuple([z.literal('')]), ids]),
  taskDoneState: filter,
  scheduledState: filter,
  backlogState: filter.optional(),
  isParentTasksOnly: z.boolean(),
  sortBy: z.enum(['dueDate', 'created', 'title', 'timeEstimate']).optional(),
  sortDir: z.enum(['asc', 'desc']).optional(),
  sortKey: rule,
  dueState: rule,
  deadlineState: rule,
  estimateRule: rule,
  timeSpentRule: rule,
  priorityRule: rule,
  isUntagged: z.boolean().optional(),
});
const board = z.strictObject({
  id,
  title: z.string().min(1),
  cols: z.int().positive(),
  boardCols: z.int().min(2).optional(),
  panels: z.array(panel),
});
// Snapshots can carry legacy projectId and additional fields. Never project them back into an op.
const storedPanel = z.looseObject({
  ...panel.shape,
  projectIds: panel.shape.projectIds.optional(),
});
const storedBoard = z.looseObject({ ...board.shape, panels: z.array(storedPanel) });
const slice = z.looseObject({ boardCfgs: z.array(storedBoard) });
type Board = z.infer<typeof storedBoard>;

function checkIds(rows: Board[]) {
  // Both panels and boards are addressed as BOARD in the journal.
  const keys = rows.flatMap((b) => [b.id, ...b.panels.map((p) => p.id)]);
  requireValid(new Set(keys).size === keys.length, 'REFERENCE');
}

// SP keeps stale order hints and filters after deletions. Only new references must resolve.
function known(entities: Record<string, { id: string }>, ids: string[], prior?: string[]) {
  const stored = new Set(prior);
  return ids.every((k) => stored.has(k) || entities[k]?.id === k);
}

function checkPanels(s: State, panels: Board['panels'], previous: Board['panels'] = []) {
  const stored = new Map(previous.map((p) => [p.id, p]));
  for (const p of panels) {
    const old = stored.get(p.id);
    if (p === old) continue;
    requireValid(
      known(s.task.entities, p.taskIds, old?.taskIds) &&
        known(s.project.entities, p.projectIds?.filter(Boolean) ?? [], old?.projectIds) &&
        known(s.tag.entities, p.includedTagIds, old?.includedTagIds) &&
        known(s.tag.entities, p.excludedTagIds, old?.excludedTagIds),
      'REFERENCE',
    );
  }
}

function boards(s: State) {
  requireValid(s.boards !== undefined, 'MISSING_SLICE');
  const parsed = slice.safeParse(s.boards);
  requireValid(parsed.success, 'SNAPSHOT');
  checkIds(parsed.data.boardCfgs);
  return parsed.data;
}

export function boardRows(s: State, includePanels = false) {
  return boards(s).boardCfgs.map(({ id, title, cols, panels }) => ({
    id,
    title,
    cols,
    panelCount: panels.length,
    ...(includePanels && { panels: panels.map(({ id, title }) => ({ id, title })) }),
  }));
}

function template(id: string, title: string): Board {
  // DEFAULT_PANEL_CFG with SP's UnDone / Done filters and translated column headings.
  const column = (key: 'TO_DO' | 'DONE', taskDoneState: 3 | 2): Board['panels'][number] => ({
    id: `${id}-${key}`,
    title: `F.BOARDS.DEFAULT.${key}`,
    taskIds: [],
    includedTagIds: [],
    excludedTagIds: [],
    projectIds: [''],
    taskDoneState,
    scheduledState: 1,
    backlogState: 1,
    isParentTasksOnly: false,
  });
  return { id, title, cols: 2, panels: [column('TO_DO', 3), column('DONE', 2)] };
}

function checkTitle(title: string) {
  requireValid(
    typeof title === 'string' && title && title === title.trim() && title.length <= 500,
    'INVALID_PARAMS',
  );
}

function owned(s: State, id: string, editingPanel = false) {
  const current = boards(s).boardCfgs.find((b) => b.id === id);
  requireValid(current, 'NOT_FOUND');
  const expected = template(id, current.title);
  if (editingPanel) {
    // The editor echoes current headings and manual order, never arbitrary snapshot fields.
    for (const [i, p] of expected.panels.entries()) {
      const stored = current.panels[i];
      requireValid(stored, 'UNSUPPORTED');
      p.title = stored.title;
      p.taskIds = stored.taskIds;
    }
  }
  requireValid(id.startsWith('mcp-board-') && isDeepStrictEqual(current, expected), 'UNSUPPORTED');
  return current;
}

function change(
  actionType: string,
  opType: Change['opType'],
  entityId: string,
  actionPayload: object,
): Change {
  return {
    actionType,
    opType,
    entityType: 'BOARD',
    entityId,
    payload: { actionPayload, entityChanges: [] },
  };
}

export function createBoard(s: State, title: string): Change {
  checkTitle(title);
  const board = template(`mcp-board-${crypto.randomUUID()}`, title);
  checkIds([...boards(s).boardCfgs, board]);
  return change(add, 'CRT', board.id, { board });
}

export function renameBoard(s: State, id: string, title: string): Change {
  checkTitle(title);
  requireValid(owned(s, id).title !== title, 'CONFLICT');
  return change(update, 'UPD', id, { id, updates: { title } });
}

export function renameBoardPanel(s: State, id: string, panelId: string, title: string): Change {
  checkTitle(title);
  const { panels } = owned(s, id, true);
  const target = panels.find((p) => p.id === panelId);
  requireValid(target, 'REFERENCE');
  requireValid(target.title !== title, 'CONFLICT');
  target.title = title;
  return change(update, 'UPD', id, { id, updates: { panels } });
}

export function reorderBoards(s: State, keys: string[]): Change {
  const parsed = boardOrder.safeParse(keys);
  requireValid(parsed.success, 'INVALID_PARAMS');
  const ids = parsed.data;
  const current = boards(s).boardCfgs.map((b) => b.id);
  const wanted = new Set(ids);
  requireValid(current.length === ids.length && current.every((k) => wanted.has(k)), 'REFERENCE');
  requireValid(!isDeepStrictEqual(current, ids), 'CONFLICT');
  return { ...change(sort, 'MOV', ids[0], { ids }), entityIds: [...ids] };
}

export function deleteBoard(s: State, id: string, title: string): Change {
  checkTitle(title);
  requireValid(owned(s, id).title === title, 'CONFLICT');
  requireValid(s.globalConfig?.misc?.defaultStartPage !== `view:${id}`, 'REFERENCE');
  return change(remove, 'DEL', id, { id });
}

const updates = board
  .omit({ id: true })
  .partial()
  .refine((p) => Object.keys(p).length > 0 && Object.values(p).every((v) => v !== undefined));
const envelope = z.strictObject({
  actionPayload: z.union([
    z.strictObject({ board }),
    z.strictObject({ id, updates }),
    z.strictObject({ id }),
    z.strictObject({ ids: sortIds.min(1) }),
    z.strictObject({ panelId: id, taskIds: ids }),
    z.strictObject({
      panelCfg: z.strictObject({
        ...storedPanel.shape,
        sortByDue: z.enum(['off', 'asc', 'desc']).optional(),
      }),
    }),
  ]),
  entityChanges: z.tuple([]),
});

export const applyBoard: typeof apply = (s, op, payload) => {
  const parsed = envelope.safeParse(payload);
  requireValid(parsed.success, 'DELTA');
  const a = parsed.data.actionPayload;
  const current = boards(s);
  const rows = current.boardCfgs;
  const meta = (type: string, kind: Change['opType'], keys: string[]) => {
    requireValid(
      op.entityType === 'BOARD' && op.actionType === type && op.opType === kind,
      'UNSUPPORTED',
    );
    requireValid(
      op.entityId === keys[0] &&
        (op.entityIds === undefined ? type !== sort : isDeepStrictEqual(op.entityIds, keys)),
      'REFERENCE',
    );
  };
  let expected: Board[];
  if ('ids' in a) {
    meta(sort, 'MOV', a.ids);
    const byId = new Map(rows.map((b) => [b.id, b]));
    const seen = new Set(a.ids);
    requireValid(
      a.ids.every((k) => byId.has(k)),
      'REFERENCE',
    );
    expected = [...a.ids.map((k) => byId.get(k)!), ...rows.filter((b) => !seen.has(b.id))];
  } else if ('panelCfg' in a || 'panelId' in a) {
    const panelId = 'panelCfg' in a ? a.panelCfg.id : a.panelId;
    meta('panelCfg' in a ? panelUpdate : order, 'UPD', [panelId]);
    const target = rows.find((b) => b.panels.some((p) => p.id === panelId));
    requireValid(target, 'REFERENCE');
    if ('panelCfg' in a) {
      // SP 6104ba7 declares this action but its reducer handler is commented out.
      checkPanels(s, [a.panelCfg], target.panels);
      expected = rows;
    } else {
      const panels = target.panels.map((p) =>
        p.id === panelId ? { ...p, taskIds: a.taskIds } : p,
      );
      checkPanels(s, panels, target.panels);
      expected = rows.map((b) => (b === target ? { ...b, panels } : b));
    }
  } else if ('board' in a) {
    meta(add, 'CRT', [a.board.id]);
    expected = [...rows, a.board];
    checkIds(expected);
    checkPanels(s, a.board.panels);
  } else {
    const target = rows.find((b) => b.id === a.id);
    requireValid(target, 'REFERENCE');
    if ('updates' in a) {
      meta(update, 'UPD', [a.id]);
      // Only a panel-order action owns an existing panel's taskIds (#11388).
      const orders = new Map(target.panels.map((p) => [p.id, p.taskIds]));
      const panels =
        a.updates.panels?.map((p) => ({ ...p, taskIds: orders.get(p.id) ?? p.taskIds })) ??
        target.panels;
      if (a.updates.panels) checkPanels(s, panels, target.panels);
      expected = rows.map((b) => (b === target ? { ...b, ...a.updates, panels } : b));
      checkIds(expected);
    } else {
      meta(remove, 'DEL', [a.id]);
      expected = rows.filter((b) => b !== target);
    }
  }
  const before = { ...s, tasks: s.task, projects: s.project };
  const next = reduce(before, { type: op.actionType, ...a });
  requireValid(
    isDeepStrictEqual(next, { ...before, boards: { ...current, boardCfgs: expected } }),
    'REDUCER',
  );
  return { ...s, boards: next.boards };
};
