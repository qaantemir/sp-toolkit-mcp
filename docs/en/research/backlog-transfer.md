# Moving between main project list and backlog

[Русский](../../ru/research/backlog-transfer.md) · [Documentation](../README.md)

Verified against [SP 20.4.0,
`6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8).
[`applyBacklog`](../../../src/backlog.ts) processes three actions through `backlogTypes`. These
are separate operations from `Auto Move` and reordering within a single list.

## Journal Contract

| [Action creator](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.actions.ts#L268-L311) | Metadata and `entityId` | `actionPayload` |
|---|---|---|
| `[Project] Move Task from regular to backlog` | `TASK / MOV`, `taskId` | `{taskId, workContextId, afterTaskId}` |
| `[Project] Move Task from backlog to regular` | `TASK / MOV`, `taskId` | `{taskId, workContextId, afterTaskId, src: "BACKLOG", target: "UNDONE" or "DONE"}` |
| `[Project] Move all backlog tasks to regular` | `PROJECT / UPD`, `projectId` | `{projectId}` |

[Snapshot](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L262-L346)
separates `type` and `meta`, forms `{actionPayload, entityChanges: []}` and
`entityIds: [entityId]`. The server [collapses one
ID](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L695-L706)
and [drops the array upon
delivery](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-download.service.ts#L75-L85).
If the array exists, it must exactly match the single ID in the body. Even during bulk move of
task IDs, there are no IDs in the metadata.

## Order and relationships

- [Dragging](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task-list/task-list.component.ts#L1060-L1083)
  and
  [TaskService.move](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task.service.ts#L573-L621)
  set the predecessor in the target list. `workContextId` — project ID.
  [Reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.reducer.ts#L307-L358)
  removes the ID from the original list and inserts it after `afterTaskId`. `null` means the
  beginning, except when returning to `DONE`: then the ID is placed at the end **of all**
  `taskIds`. When the anchor is non-null, `DONE` does not override the position.
- An active project with two non-overlapping lists of root tasks is required. For a single
  move operation, the backlog must be enabled. The task must exist in the source; [replay from
  snapshot](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.reducer.spec.ts#L479-L503)
  is allowed only when the exact position in the destination is already known. Self-reference
  and missing anchor block reading: [append to end in
  SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/work-context/store/work-context-meta.helper.ts#L18-L48)
  fails to distinguish between concurrent deletion and a foreign ID.
- [The bulk
  reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.reducer.ts#L615-L627)
  sets `taskIds = [...taskIds, ...backlogTaskIds]`, `backlogTaskIds = []`. The order includes
  completed tasks. An empty backlog is acceptable as input. The move operation itself does not
  change `isEnableBacklog`. When backlog is disabled, the [local
  effect](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.effects.ts#L61-L72)
  sends this `UPD` **after** a separate `[Project] Update Project` with
  `isEnableBacklog: false`. Thus, disabled backlog is accepted. Support for previous setting
  changes depends on a separate project schema `Update Project`.
- Before application, relationships are validated [through `validate`](../../../src/state.ts).
  The full result of original reducers is verified against expected lists using two lists. The
  task tree, section membership, tags, dates, Planner, and other state slices are preserved.
  [Direct dragging between a section and
  backlog](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task-list/task-list.component.ts#L432-L445)
  in the SP interface is blocked.

## Effects and write preparation

[Remote
replay](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/local-actions.token.ts#L9-L38)
does not trigger local effects. When the writer [returns to
`UNDONE`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task-related-model.effects.ts#L90-L135),
it generates a separate `[Task Shared] updateTask` with `isDone: false`; in `DONE`, it creates
one with `isDone: true` only for an open task. The `MOV` operation does not overwrite `doneOn`
and `wontDoOn`. [Removing the current
task](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task-internal.effects.ts#L286-L315)
occurs locally upon moving to backlog. The [Plugin
hook](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/plugin-hooks.effects.ts#L340-L380)
uses `dispatch: false`.

`moveAllBacklogToRegular(state, projectId, expectedTaskIds)` returns one `Change`. For
example, for `taskIds: ["r"]`, `backlogTaskIds: ["b", "a"]`, you must pass `["b", "a"]`; after
application, you get `["r", "b", "a"]` and `[]`. A backlog must be enabled for preparation. An
empty confirmation is rejected (`INVALID_PARAMS`), any discrepancy in composition or order —
`CONFLICT`, a marker `SP-TEST-` among the tasks being moved or their children — `FORBIDDEN`.

**Confirmation boundary:** The list is verified against the latest local state. The encrypted
body contains only `projectId`. [The server checks for conflicts by type and
ID](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L300-L336),
while
[`lastKnownServerSeq`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/sync.service.ts#L274-L296)
does not provide atomic list validation. A concurrent `TASK / MOV` operation may alter the
list composition before the `PROJECT / UPD` is applied. Checks for `expectedSeq`, clock time,
receipts, and the final order of both lists are required. For moving only specific IDs during
conflicts, use separate `remove_from_backlog` operations with repeated reads between entries.

## Checks

[Synthetic tests](../../../test/backlog.test.ts) verify routing, order, recurrence, individual
completion, relationship immutability, and failures. Additionally, in Node memory, original
action creators and `projectReducer` from the specified SHA are stored. For both lists of
length 0–4, all tasks and positions in the backlog are verified, returns to `DONE`/`UNDONE`
with `null` and corresponding status anchors, bulk moves for both flag values. 400 transitions
and their recurrences matched. Full client verification and SuperSync exchange through
SuperSync in this local run were not included.
