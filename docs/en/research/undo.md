# Replaying the undo of a task deletion

[Русский](../../ru/research/undo.md) · [Documentation](../README.md)

[`applyUndo`](../../../src/undo.ts) · [tests](../../../test/undo.test.ts) · verified against clean
checkout [SP 20.4.0,
`6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8).
This is the Undo button from the [task deletion
notification](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task-ui.effects.ts#L134-L161).
Restoring from the trash uses a different [creator
`restoreTask`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/recently-deleted/recently-deleted.service.ts#L118-L133).

## Journal Contract

- [Creator](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L265-L287):
  `[Task Shared] restoreDeletedTask`, `isPersistent: true`, `TASK`, **`UPD`**,
  `entityId = task.id` even for the tree.
  [Write](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L264-L346)
  adds `entityIds: [task.id]`. The server
  [collapses](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L695-L706)
  such a list and [drops it during
  download](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-download.service.ts#L76-L86).
  Other IDs, empty array, duplicates, or child enumerations are rejected.
- Decoded body — `{actionPayload, entityChanges: []}`.
  [Extractor](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-capture.service.ts#L239-L262)
  does not build individual deltas;
  [upload](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/operation-log-upload.service.ts#L805-L844)
  stores snapshots.
  [Converter](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/operation-converter.util.ts#L403-L430)
  returns `type` and `meta.isRemote: true`. These are not present inside `actionPayload`.
- [Capture before local
  `deleteTask`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/undo-task-delete.meta-reducer.ts#L71-L200)
  saves `task`, `deletedTaskEntities`, `tagTaskIdMap` and exactly one context:
  `projectContext` with both project lists or `parentContext` with child order. [Children come
  from the
  store](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/util/with-stored-sub-tasks.ts#L4-L18)
  because the UI may hide some. A leaf may have a raw `task` without `subTasks`. The map must
  contain only this family. Checks cover keys, `subTaskIds` order against `subTasks`, common
  project, parent and exact equality of copies. The map also permits a [plain `Task` without a
  nested
  list](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-crud.reducer.spec.ts#L3945-L3979)
  for the root.

## Result and effects

[CRUD
meta-reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-crud.reducer.ts#L624-L788)
adds entities in the order of dictionary keys. Each top-level object receives a local
`modified = Date.now()`; nested copies preserve the original timestamps. We verify that each
new timestamp falls within the call interval and matches exactly.
**total** number of NgRx results matching the expected state, including foreign state slices.

- For a project, one list changes — `taskIds` or `backlogTaskIds`. Insertion occurs at a
  numerical index from the snapshot, up to the end of the current list. Subsequent additions
  and reordering are preserved. The same rule applies to children and each tag, where only IDs
  that were previously present in the dictionary are included.
  [TODAY](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/tag.const.ts#L9-L21)
  defines the order and is not included in `task.tagIds`. [Planner preserves positions for
  Undo](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/planner/store/planner.reducer.ts#L75-L85);
  the remaining position must match `dueDay`. Deleted [membership in a
  section](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/section-shared.reducer.ts#L387-L447)
  is not restored. [Undo does not include an archive
  handler](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L53-L67).
- When returning a single child, the parent's
  [evaluation](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/util/sum-sub-task-time-left.ts#L3-L18)
  equals the sum of positive balances of unfinished children. Since the composition only
  grows, [time
  transfer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.util.ts#L82-L153)
  provides at most the accumulated time and new sum of children per day, without zero-day
  entries. This excludes double-counting of time from the last deleted child.
- For
  [ICAL](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L26-L33)
  from the [list of rejected
  events](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-crud.reducer.ts#L392-L450),
  only pairs `issueProviderId`/`issueId` of restored tasks, including children, are removed.
  When the last event is deleted, the provider key is removed.
- Through
  [LOCAL_ACTIONS](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/local-actions.token.ts#L31-L64)
  the [calendar
  banner](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/calendar-integration/store/calendar-integration.effects.ts#L288-L308),
  [cancellation of delayed issue
  deletion](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/issue/two-way-sync/issue-two-way-sync.effects.ts#L454-L485),
  and [template update for recurring
  parent](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.effects.ts#L539-L621)
  operate. Changing a rule is a separate operation.
  [Trash](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/recently-deleted/recently-deleted.service.ts#L31-L98)
  and [time
  accumulator](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task-time-sync.service.ts#L135-L150)
  are local. Replay does not trigger these effects.

## Boundaries and verification

Tree up to two levels and up to 1000 entities (local limit) is accepted. Both archives are
required to avoid collisions. Repeated addition of active ID, incomplete relationships,
missing project, parent, or tag, duplicates, inconsistent time, and unknown task fields are
blocked. Relationship with ICAL is supported; other issues and `nestedUnderId` are outside the
schema. For a recurring root, a [deterministic
ID](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/get-repeatable-task-id.util.ts#L58-L82)
is required, an active reference to the recurrence rule, absence of exceptions, and no other
task in the same day series. Moving `dueDay` does not change the original day. The cursor does
not shift. Lack of history before a snapshot does not allow proving the fact of original
deletion. In the full journal, the preceding `deleteTask` must separately pass through its
[handler](../../../src/state.ts).

`node_modules/.bin/vitest run --no-cache test/undo.test.ts` — 12/12. Additional in Node, SP
sources are loaded into memory with parameters [generator](../../../scripts/reducers.mjs),
`write: false`, `undoTaskDeleteMetaReducer`, original creators, and `convertOpToAction`. After
the current `deleteTask`, `getLastDeletePayload()` is retrieved, `restoreDeletedTask` is
called, and the body passes JSON round-trip. With fixed clock times, `deepStrictEqual` of all
SP and MCP state slices matches in 7/7 cases: raw leaf, backlog, tree with late addition,
single child after additional time accounting, child with neighbor, ICAL, recurrence instance.
The check is limited to reducers in memory; independent client and SuperSync transmission for
this action have not been verified.
