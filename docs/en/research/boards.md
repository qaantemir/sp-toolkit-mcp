# SP Boards and Panels 20.4.0

[Русский](../../ru/research/boards.md) · [Documentation](../README.md)

Verified against `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`. In the [registry][registry]
`BOARD` — array `boards.boardCfgs`. In [creators][actions], the board and its panels use a
shared ID space. [OperationLogEffects][capture] stores `actionPayload` without `type` and
`meta`, `entityChanges: []`, for sorting — `entityIds: ids`, `entityId: ids[0]`. For a single
MCP action, the `entityId` is checked, and if provided, `entityIds: [entityId]` is used.

| `[Boards] …` | Code, key | `actionPayload` and result [reducer][reducer] |
|---|---|---|
| `Add Board` | CRT, `board.id` | `{board}` — addition to the end. |
| `Update Board` | UPD, `id` | `{id, updates}` — only modified board fields. For existing panels, the current card order is preserved. |
| `Remove Board` | DEL, `id` | `{id}` — removal of the board; tasks remain. |
| `Update Panel Cfg` | UPD, `panelCfg.id` | `{panelCfg}` — verified **absence of change**. Only incoming action. |
| `Update Panel Cfg TaskIds` | UPD, `panelId` | `{panelId, taskIds}` — replacement of manual ordering hints for a single panel. |
| `Sort Boards` | MOV, `ids[0]` | `{ids}` — specified boards in the given order; boards not specified are preserved at the end in replay. |

## Why renaming uses `Update Board`

For `Update Panel Cfg` there is a creator, but [the handler is commented out][inactive]. In
this SHA, there is no separate effect or meta-reducer that would apply `panelCfg`. [Replay
MCP](../../../src/boards.ts) checks the type, ID of the existing panel, strict [schema][model],
and new references to tasks, projects, and tags. Missing `projectIds` and outdated
`sortByDue: 'off' | 'asc' | 'desc'` are allowed. Already saved outdated references may remain.
Then the original reducer is executed and the integrity of the entire state is verified, even
if different titles and card orders are received. Unknown fields, duplicate IDs, and
additional changes are not accepted.

[Editor][editor] sends `Update Board` with ID **board ID** and `updates: {panels}` when
modifying the title. [getViewUpdates][updates] passes all panels with current `taskIds` for
compatibility with older receivers. In this SHA [keepStoredTaskIds][order] protects against
overwriting a more recent card order (#11388).

## MCP Contract

- `list_boards {}` preserves the previous result `id, title, cols, panelCount`. When
  `{"includePanels":true}` is specified, it adds `panels: [{id,title}]` in display order.
  Headers are stored as text or translation keys. Filters, `taskIds`, and additional fields
  are not returned. Pagination limits results to 1–100 boards, with a response size limit of
  64 KiB.
- `rename_board_panel {"expectedSeq":7,"id":"mcp-board-b","panelId":"mcp-board-b-TO_DO","title":"In progress"}`
  changes one panel title (1–500 characters). A two-column MCP board is supported, where only
  panel titles and manual card ordering differ from the template. Unknown fields from a
  neighboring panel block delivery. Returns the board ID.
- `reorder_boards {"expectedSeq":8,"ids":["b","a"]}` — example for two boards. As the [SP side
  menu][sort], the command sends the **entire** order: 2–[1000][limit] unique IDs without gaps
  or new boards. It returns the first ID of the new order. A single `seq` must be used when
  reading multiple pages.
- Both commands require `read-write` and a fresh `expectedSeq`. Confirmation:
  `data: {status:"confirmed", id, operationId}`. Replaying the current value — `CONFLICT`;
  invalid format — `INVALID_PARAMS`, unknown board during edit — `NOT_FOUND`, foreign panel or
  mismatched board composition — `REFERENCE`, non-standard structure during edit —
  `UNSUPPORTED`. `expectedSeq` verification is local and not server-side CAS.
- `rename_board` and `delete_board` still require the original template. First restore the
  titles `F.BOARDS.DEFAULT.TO_DO` and `F.BOARDS.DEFAULT.DONE`; manual `taskIds` must be empty.
  Deletion requires an exact name, absence of start page association, and
  `SP_ALLOW_DESTRUCTIVE_OPERATIONS=true`.

## Checks and SDK Integration

[Unit](../../../test/boards.test.ts) verifies replay with `vendor/reducers.js`, operation
composition, hidden field preservation, and order, rejects on substitution, and checks the
cleanup scenario on synthetic state. This is not evidence of SDK passing through stdio, Web,
or cloud.

[boardCycle](../../../test/boards.mjs) without `reorder` preserves the old scenario. For an
extended cycle in `test/domains.mjs`, a separate `call` is required: a general `write` checks
ownership of **all** `args.ids`, and the immutable prefix may include SP boards. Before
delivery, the current list and membership of the two movable IDs are verified.

```js
await boardCycle({
  run, write, read,
  reorder: async (ids) => {
    const { items, total } = await read('list_boards', { limit: 100 });
    const current = items.map((b) => b.id);
    const pair = current.slice(-2).reverse();
    if (total !== current.length || pair.length !== 2 || !pair.every((id) => owned.has(id)) ||
        !isDeepStrictEqual(ids, [...current.slice(0, -2), ...pair])) throw Error('OWNER');
    const r = await call('reorder_boards', { expectedSeq: seq, ids });
    if (r.seq !== seq + 1 || r.data.status !== 'confirmed' || r.data.id !== ids[0])
      throw Error('ACK');
    seq = r.seq;
    if (await verify(seq, 'reorder_boards', pair, owned) !== undefined) throw Error('STALE');
    return r.data.id;
  },
});
```

The cycle requires the full original page and space for two boards. Only two new boards at the
end of the list are swapped. In `finally`, the expected projection is verified, the original
title is returned, and only objects are deleted by received IDs with exact confirmation of
names. After each deletion, the entire list is checked, and at the end, equality to the
original is confirmed. If an external edit occurs or if the result is ambiguous, cleanup is
halted. For independent verification, compare `boards.boardCfgs` in SP before and after each
step, including `panels` and `taskIds`, and perform a read from a cold start.

[registry]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/core/entity-registry.ts#L309-L315
[actions]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/boards/store/boards.actions.ts#L6-L83
[capture]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L262-L346
[reducer]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/boards/store/boards.reducer.ts#L159-L263
[inactive]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/boards/store/boards.reducer.ts#L189-L220
[model]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/boards/boards.model.ts#L22-L93
[editor]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/boards/board-edit/board-edit.component.ts#L50-L66
[updates]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/boards/view-editor/view-editor.util.ts#L691-L726
[order]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/boards/store/boards.reducer.ts#L15-L33
[sort]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/core-ui/magic-side-nav/nav-view-group/nav-view-group.component.ts#L106-L116
[limit]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/shared-schema/src/supersync-http-constants.ts#L8
