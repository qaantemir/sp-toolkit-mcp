# Incoming bulk task edits and legacy tag actions

[Русский](../../ru/research/task-bulk.md) · [Documentation](../README.md)

Verified against clean checkout [SP 20.4.0,
`6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8).
Handler — [`src/task-bulk.ts`](../../../src/task-bulk.ts), only replay.

## Journal format

All four actions — `UPD` — are processed, even when `meta.isBulk: true`.
[Capture](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L297-L346)
stores `entityId = entityIds[0]`, `actionPayload` without `meta` and `type`, and
[`entityChanges: []`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-capture.service.ts#L239-L262).
The list of IDs is verified against the decrypted body entirely and in order. The absence of
`entityIds` is allowed only for a single ID: the server [collapses such a
list](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L695-L706)
and [does not return an empty
response](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-download.service.ts#L76-L86).
Empty batches, duplicates, unknown fields, incomplete references, and more than 1000 IDs are
rejected.

| Action creator | Entity and ID | `actionPayload` |
|---|---|---|
| [`[Task Shared] updateTasks`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L438-L449) | `TASK`, ID string | `{tasks: [{id, changes}, …]}` |
| [`[Task] Update multiple Tasks (simple)`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.actions.ts#L27-L39) | `TASK`, row IDs | `{taskUpdates: [{id, changes}, …], isIgnoreShortSyntax?: boolean}` |
| [`[Task Shared] addTagToTask`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L521-L530) | `TASK`, **`[taskId, tagId]`** | `{taskId, tagId}` |
| [`[Task Shared] removeTagsForAllTasks`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L532-L541) | `TAG`, tag IDs | `{tagIdsToRemove: […]}` |

`[Task] Update Tasks` in this revision is absent, [list of aliases is
empty](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/operation-converter.util.ts#L55-L67).
`[Task] Remove Tags from all Tasks` — a separate non-persistent action.

## Tasks and Archive

- Both [active
  reducers](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.ts#L379-L400)
  call `taskAdapter.updateMany`, without individual CRUD operations or automatic `modified`.
  Non-empty changes to `title`, `notes`, `priority` (1–3 or `null`), `modified` are accepted,
  with reordering of regular `tagIds` without altering the set composition. For tasks without
  a parent or children — `timeEstimate`, `isDone: true` together with a numeric `doneOn` are
  accepted. The
  [converter](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/operation-converter.util.ts#L151-L197)
  fills in time only in `updateTask`. Reopening, moving a project, tree relationships,
  changing spent time, and arbitrary field clearing are excluded.
- [Shift day
  boundary](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/config/store/global-config.effects.ts#L181-L223)
  results in a separate `updateTasks` with `dueDay`. The date is ISO format without time and
  reminder. When the date changes, `planner.days` must be present and there must be no card on
  another day. Planner lists and TODAY remain unchanged.
- Only `updateTasks` is included in the [list of archived
  effects](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L53-L67)
  among these four. The [remote
  handler](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L313-L346)
  identifies archived IDs, and the
  [service](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/task-archive.service.ts#L356-L405)
  sequentially applies `updateTask` within each archive. Both archives are required when
  accessing an archived ID. Suppose a mixed package. For the archive: `title`, `notes`,
  `priority`, standard `tagIds` (including composition replacement), `timeEstimate` for a
  single task. An example source is [editing instance
  recurrences](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.effects.ts#L841-L879).
  The archived [isolated
  store](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/task-archive.service.ts#L57-L67)
  does not contain regular tags and projects.
  [CRUD](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-crud.reducer.ts#L885-L997)
  may omit `projectId` and always sets the local `modified`. The tag's presence within the
  call interval and exact equality of all other fields are verified. Packages with unknown
  intent are not applied partially.

## Why can't you add reverse links?

The legacy
[addTagToTask](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.ts#L627-L641)
appends a tag to `task.tagIds` without duplicates. [Removing
assignments](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/tag-shared.reducer.ts#L330-L362)
only filters `tagIds` on all active tasks, including children and backlog tasks. This is **not
tag deletion**: archives, rules, providers, sessions and `tag.taskIds` do not change. The
[issue
effect](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/issue/two-way-sync/issue-two-way-sync.effects.ts#L245-L295)
listens to `LOCAL_ACTIONS`. The current [generator](../../../scripts/reducers.mjs) lacks
`tagSharedMetaReducer`. To avoid a silent no-op, the module passes [its
rows](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/tag-shared.reducer.ts#L107-L140)
to the same `taskAdapter.updateMany` via the vendored simple reducer. This is a local replay
step with no new journal entry. System or missing tags, absent `taskIds` or an unknown ID in
the target tag order block this step.

In SP `task.tagIds` defines membership, while `tag.taskIds` stores the preserved order.
[Selector](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.reducer.ts#L75-L156)
drops outdated positions, adds missing ones at the end, and hides the child under the marked
parent. This computation is for display only. Writing the result back to the state would alter
the order in subsequent actions.

**Integration boundary:** `applyTaskBulk` returns the exact intermediate state. In
[MCP](../../../src/state.ts), `validate` is stricter than [SP
check](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/validation/is-related-model-data-valid.ts#L362-L393).
Publishing via [pull](../../../src/client.ts) with remaining asymmetry is blocked by `REFERENCE`;
the check is performed and carried out before the next bulk task update. Subsequent tag
operations can restore symmetry up to the check. For full support of asymmetric ordering,
validation, `get_tasks_by_tag`, sorting, and record verification with the SP selector must be
separately coordinated. The current [client updates tags via
`updateTask`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task.service.ts#L547-L563).

## Integration and evidence

`applyTaskBulk` is connected in `src/state.ts` before the general parsing; `validate` checks
relationship consistency before publication. `task-bulk` is included in `scripts/catalog.mjs`.
Do not consider these operations commutative bulk edits of a single field: [conflict
limitation in
SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/testing/integration/unsupported-multi-entity-conflict.integration.spec.ts#L228-L256).

[Vitest](../../../test/task-bulk.test.ts): 13 checks, including full snapshots, rejections on
metadata replacement, partial application, and external modifications. Additionally, in Node
memory, original creators are collected: `taskReducer`, `tagReducer`,
`taskSharedCrudMetaReducer`, and `tagSharedMetaReducer` from checkout. With fixed clock times,
`deepStrictEqual` matched in five synthetic cases: both bulk operations, addition, removal,
mixed `updateTasks` (one active row, two young, one old). For the original order `[a]`, adding
`b` left `[a]` in the store, the selector returned `[a,b]`; removing from the original task
resulted in `[a]` and `[]`. This is a reducer check, not E2E: independent SP, journal
verification, raw lists, visible order, and both archives after restart are required for
confirmation.
