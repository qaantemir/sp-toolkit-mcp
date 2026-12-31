# Deletion after the last GET: can we limit the cascade?

[Русский](../../ru/research/cascade-race.md) · [Documentation](../README.md)

**No guarantees for a leaf task, subtask, or root with children.** In [SP 20.4.0, schema
4][sp] there is no standard delta for task deletion that is bounded by confirmed IDs under
arbitrary concurrent composition changes. The server verifies the IDs declared by the writer,
while the SP client upon reapplication discovers children. `CASCADE_CONFLICT` detects a risk
of an already-accepted entry. `moveToArchive` may also remove a child from active tasks if it
is not present in the archived copy.

**MCP Solution:** Without explicit confirmation of `SP_EXCLUSIVE_WRITER=true`, preview and
receipt verification are available, but delivery and retry are blocked.
[Verification](../../../test/recovery.test.ts) does not provide server-side isolation guarantee.

## What exactly is violated

Let `D` be the set of IDs confirmed on revision `N`, and let `A` and `A′` be the active IDs
immediately before and after the removal **on the receiver**. Non-expansion means
`A \ A′ ⊆ D`. Comparing only with revision `N` will skip a newly appeared and then vanished
task. Even under this condition, mutual references, time consistency, and correct handling of
later operations are still required. For the archive, a copy of each moved object is also
needed.

In [MCP](../../../src/commands.ts) `delete_task` for a leaf forms `deleteTask`, while for the
root with children it forms `deleteTasks` containing a complete list of confirmed IDs.
[`batch_delete_tasks`](../../../src/flows.ts) calls `delete_task` sequentially, so each batch
element has a window.

1. Author A reads `N`, confirms `D = {R}` or `{R,C}`, and completes the last GET.
2. Author B adds `X` under `R` on the same base. The server records `TASK:X / CRT` at `N+1`.
3. A sends the previous `DEL`. Its vector clock does not account for the addition, but the
   keys `TASK:R` and (for the tree) `TASK:C` do not intersect with `TASK:X`. The server
   records `DEL` at `N+2`.
4. The receiver applies both entries in order. Before `DEL`, the `R → X` link is reciprocal.
   After `DEL`, `X` is also gone, even though `X ∉ D`.

**Existing Compose evidence:** [`membershipAfterPreflight`](../../../test/races.ts#L145-L208)
delays actual POST transmission and verifies the order of both IDs in the encrypted journal
for the leaf and tree. [Run
results](../implementation-progress.md#checking-the-window-between-the-final-get-and-post) and
[diagnostics](../security.md#deletion-race) are already recorded in the project. In
[`cascadeRace` and `membershipRace`](../../../test/races.ts#L81-L143), another boundary exists:
modification of a known child intersects by ID, and a locally visible move from the last GET
can be locally halted. Rejection prior to POST does not prove atomicity of GET + POST.

## Why does the server allow such an order?

- [Contract `/ops`][http] and [E2EE handler][ingress] pass `lastKnownServerSeq`, not the
  condition `expectedSeq == lastSeq`. With [user row locking][lock], it is verified that the
  cursor of the last state change is not outdated. A regular delta `N+1` does not shift this
  boundary. Strict equality with `repairBaseServerSeq` refers to a causal full snapshot
  `REPAIR`, not to `DEL`. Replacing the entire state via import or repair is not considered a
  task deletion command.
- [Conflict keys][keys] are the union of `entityId` and `entityIds` for a given `entityType`
  and user. For [one ID][scalar] or [multiple IDs][multi], the server takes the last matching
  entry and [compares clocks][clocks]. Encrypted `parentId`, `targetTaskId` and `subTaskIds`
  are not considered. The flat [server-side `DEL` replay][flat] for snapshots [rejects
  E2EE][encrypted]. It does not determine client-side deletion semantics.
- [SP Capture][capture] transfers the ID from creator; for arrays, the first ID becomes the
  primary one. [`addSubTask`][add], [`moveSubTask`][move], and [conversion into a
  subtask][convert] declare only `X`, although they also modify the parent. [`deleteTask` and
  `deleteTasks`][del] declare the target and `taskIds`, respectively. Listing known children
  protects against direct concurrent edits of such an ID, but does not reserve the "all
  children R" relationship. The new ID is unknown in advance. Even the full snapshot does not
  cover future IDs, and the [array limit][limit] is 1000. Adding `P` to `TASK.entityIds` would
  declare `TASK:P`, not `PROJECT:P`.
- [Client conflict detection][client-conflicts] also starts with declared keys. [Partial bulk
  rejection pruning][narrow] and [recovery on parent win][recover] require an appropriate
  conflict. Such a conflict might not exist. The list of IDs limits conflict verification,
  **not** reducer operation.

After any finite number of checks A does not distinguish between two cases: absence of entry B
and presence of entry B immediately following the last check. In the second case, the same
POST is valid and has a broader effect. Repeated GET, delay, local locking, `requestId`,
receipt verification, and a more precise `dryRun` do not distinguish between these cases until
delivery. Detachment of children, moving to a separate project, "bottom-up" deletion, or
preliminary edit of the parent do not close the final window. Within one HTTP batch [results
are provided per operation][per-op]: rejection of a protective edit is not a condition for
rejection of subsequent deletion.

## What the original client removes

| Action | Actual set of active tasks to be deleted |
|---|---|
| [`deleteTask({task})`][one] | `task.id` ∪ `task.subTaskIds` **from body** ∪ all current tasks with `parentId == task.id`. Empty `subTasks` and `subTaskIds` do not prevent search by `parentId`. |
| [`deleteTasks({taskIds})`][many] | `taskIds` ∪ current direct `subTaskIds` of **each** supplied ID. Even a one-element array expands. This is a single pass over the listed targets, not recursion through discovered children. |
| [`moveToArchive({tasks})`][archive-reducer] | `deleteTaskHelper` for each passed task. [Type `UPD`][archive-creator] and [declaration of known children][archive-ids] do not restrict the search. |

An unexpected child during a single deletion triggers `devError`. In the [MCP
generator](../../../scripts/reducers.mjs#L112-L121) that throws `REDUCER`. In [production
SP][dev-error] it logs a diagnostic and deletion continues. The [bulk replay prescan][prescan]
accounts for cascades when filtering [LWW updates][bulk]. It does not restrict the reducer to
`entityIds`. [`hadSiblings`][single-crud] and `parentIdsKeepingSubTasks` govern [transfer of
the last child’s time and estimate][times], not cascade membership. The `tasks` field for bulk
deletion is [removed before transmission][strip].

### Why a subtask is not a safe exception

If `C` **remains** a subtask in a valid [two-level tree][levels], it has no children and
`deleteTasks([C])` will not expand. This must be true when applying the operation, not just at
confirmation. The usual `convertToMainTask(C)` declares `TASK:C` and conflicts with a
concurrent `DEL C`. However, the [plugin API][plugin-types] allows this request when `R → C`
in project `P`:

```json
{
  "projectId": "P",
  "operations": [
    { "type": "update", "taskId": "C", "updates": { "parentId": null } },
    { "type": "create", "tempId": "temp-x", "data": { "title": "X", "parentId": "C" } }
  ]
}
```

[Bridge][bridge] inserts the map `temp-x → X` and time. This is a single
[`batchUpdateForProject`, `PROJECT:P / BATCH`][batch], without the key `TASK:C`. The reducer
[unlinks C from R][promotion], [links X to C][creation] and [reconstructs the project
roots][roots]. Now the roots are `R,C`, the family is `C → X`; there is no entry at the third
level. Old operations `deleteTask(C)`, `deleteTasks([C])` and even `deleteTasks([R,C])` remove
X. A prohibition of such [rebinding in MCP](project-batch.md) does not prevent the original
client from recording it.

## Verification against the pinned source

Synthetic tasks from the same project, without tags, with zero time. In Node via esbuild
(`write:false`), original creators, `validateOperationPayload`, `bulkApplyOperations`,
`convertOpToAction`, [profile-specific meta-reducers][registry], and reducers for tasks,
projects, tags, sections, and Planner are compiled. The original `devError` is used with
`environment.prod`; logging and platform dependencies are mocked. Schema operations 4 have
undergone JSON serialization and payload validation. For 16 direct order variants, key
non-overlap, intermediate relationships, and final outcomes were verified both **separately
and in combination**. No errors were found in the bulk replay rejection collector.

| Original state | First B | Then outdated action A | Observation in store |
|---|---|---|---|
| Leaf `R` | Add `X` under `R` | `deleteTask(R)` or `deleteTasks([R])` | `R,X` disappear in both cases |
| `R → C` | Add `X` or [move][move-reducer] it from `S` under `R` | `deleteTasks([R,C])` | Disappears and `X`, including previously existing |
| Roots `R,X` | [Make X a subtask of R][convert-reducer] | `deleteTask(R)` | Disappears and `X` |
| `R → C` | The above-described `PROJECT:P / BATCH` | Each of the three deletion variants from `C` | Disappeared and `X` |
| Leaf `R` | Add `X` under `R` | `batchUpdateForProject` with `delete R` | Disappears and `X` |
| Completed `R` | In `PROJECT:P / BATCH` create `X` under `R` | `moveToArchive` with snapshot `R` | `X` disappeared; `flattenTasks` for archive returned only `[R]` |
| `R → C`, root `S` | Move `C` to `S` via standard `moveSubTask` | `deleteTask(R)` with old `subTaskIds:[C]` | `C` is deleted, `C` remains in `S.subTaskIds` |
| `R → C`, root `S` | Rebind `C` to `S` via `PROJECT:P / BATCH` | `deleteTask(C)` / `deleteTasks([R,C])` | Single left `S` with a reference to missing `C`; bulk cleared `S` but removed already moved `C` |
| `R → C` | Normal `convertToMainTask(C)`, then `addSubTask(X,C)` | Project batch `delete C`, also with preliminary `update C {subTaskIds:[]}` within the batch | In both cases, `X` disappears |
| Leaf task `R` of project `P` | Add `X` under `R` | `deleteProject(P)` with `allTaskIds:[R]` | The list is expanded to `[R,X]`, the project and both tasks are deleted |

**Reverse order** verified by one batch: after both deletion variants, the `addSubTask(X,R)`
[returns previous state][add-reducer], `X` is not created. When the target is missing,
`moveSubTask` [is ignored][move-reducer] (by code). This is another intention loss, not an
expansion of the `DEL` itself. Experiments verify client-side replay, not the full sync with
conflict resolution, IndexedDB, or UI. A new server-side, Web, or cloud run has not been
performed.

## Why the alternatives provide no guarantee

- **Tombstone.** The [`EntityChange` type][change] and [validator][tombstone] allow minimal
  `changes` for `DEL`. But [capture][extract] produces `entityChanges: []` here, and the
  [converter][converter] passes the original `actionPayload` with the action type to the
  reducer. [Collecting deleted IDs][deleted-ids] helps with recovery; it does not perform
  deletion. The [action set][actions] includes neither a command to delete exactly the
  specified IDs nor a synchronized soft-delete flag for tasks. [iCal markers][ical] concern
  reimporting events. An empty body, made-up field or dummy target cannot replace the actual
  action creator.
- **Archive and trash.** The [remote handler][archive-handler] sends only the [expanded
  snapshots from the body][flatten] to the [write `archiveYoung`][archive-write], not the
  search result for children in store. Historical time is transferred concurrently. Regular
  `deleteTask(s)` [do not trigger the archive handler][archive-actions]; [internal removal
  from archives][archive-local] is not a separate network command. "Recently deleted" — is a
  [local attempt at preservation][trash] based on the state [before the entire
  batch][trash-snapshot]: a record created within batch `X` might not exist there. Undo,
  restore, and subsequent compensation do not guarantee either the original copy or the
  absence of already observed deletion.
- **Project package.** [`delete` reads the current `subTaskIds`][batch-delete] before applying
  accumulated updates. Then [general cleanup][orphans] can remove orphans and their
  descendants. When selecting `PROJECT:P` as the deletion key, regular `TASK:C` and `TASK:X`
  no longer intersect with it.
- **Delete the container.** The [task reducer][project-tasks] takes `allTaskIds`, but [before
  it runs][project-meta] the list [expands][enrich] to include active roots, backlog tasks and
  their children. The [project, time, rules][project] and [archive data][project-archive] are
  also deleted. Deleting a tag [can include orphan tasks with their current children][tag].
  This is not equivalent to deleting selected tasks.

## Proposed write limits and regression criteria

1. **For arbitrary writers — rejection before write.** In [commands](../../../src/commands.ts)
   and [bulk scenario](../../../src/flows.ts), reject execution of `delete_task`,
   `batch_delete_tasks`, `archive_task` with `UNSUPPORTED` until the queue is created and
   until the first element of the batch is processed. Keep `dryRun` as an evaluation on this
   revision. Deletion of individual subtasks is already
   [excluded](../../../src/hierarchy.ts#L12-L23); do not open it as a workaround.
   `SP_ALLOW_DESTRUCTIVE_OPERATIONS` grants permission, but not exclusivity. An empty list
   `sessionDays` does not exclude changes to the tree structure.
2. **Unified verification in [Write Engine](../../../src/client.ts).** Verify actions
   `deleteTask`, `deleteTasks`, `moveToArchive` before `prepare`/saving and during `transmit`
   prior to POST. Simply hiding entries in `tools/list` is insufficient. Retry commands,
   `sync_push` and `sync_now` with IDs go through `pending().resume`. For older entries,
   retain verification by reading the original ID, author, metadata, time, ciphertext, and
   operation result at the position. In case of uncertainty, preserve the encrypted queue, do
   not retry, and do not modify timestamps. Independently verify permissions for verification
   and removal of confirmed entries.
3. **After possible POST** store a strict [replay MCP](../../../src/state.ts#L444-L525).
   `CASCADE_CONFLICT` upon deletion or `moveToArchive` means that the operation clock does not
   cover previous data changes. This is not proof of specific loss. `serverSeq` is the
   operation position, `operationId` is for exact queue matching. An unsupported preceding
   `BATCH` may stop replay before cascade verification. Stop writing, preserve independent
   copies until further sync, verify the journal, relationships, timestamps, and archives on
   both sides. Do not skip the line, do not perform automatic restore or reset.
4. **Practical alternative** — explicitly selected `complete_task`, if the goal is actual
   completion. This is a status change, not deletion, and does not prevent subsequent
   auto-archiving. For true deletion, external coordination is required: first synchronize all
   devices and clear their queues, stop other writers including plugins and background
   processes, re-check the tree, perform and verify the operation, allow others to receive the
   result before resuming edits. A device with pending entries excludes this assumption. This
   operational condition cannot be established by MCP based on a list of devices.
5. **Acceptance criteria.** In denial mode verify zero POST requests and zero new queue
   entries, including direct calls, retries, restarts and cases with destructive operations
   enabled. Revisiting the limit requires a verified upstream contract: atomic refusal on a
   base change or deletion limited by the receiver with defined handling of surviving
   children. Late links also need defined semantics: a cursor check only on `DEL` cannot solve
   `DEL → CRT`. Repeat both orders in Compose with an independent SP client, separate and
   combined replay, lost responses and cold start. Compare `A \ A′`, preservation of `X`,
   project and backlog, parents, tags, sections, time and both archives. Until then confirmed
   delivery does not resolve the integrity blocker.

[sp]: https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8
[http]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/shared-schema/src/supersync-http-contract.ts#L56-L104
[limit]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/shared-schema/src/supersync-http-constants.ts#L5-L19
[ingress]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/sync.routes.ops-handler.ts#L93-L135
[lock]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/sync.service.ts#L218-L316
[keys]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L647-L661
[scalar]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L329-L456
[multi]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L160-L215
[clocks]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L217-L291
[flat]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/op-replay.ts#L295-L312
[encrypted]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/op-replay.ts#L155-L162
[per-op]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/sync.service.ts#L383-L425
[capture]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L297-L349
[add]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.actions.ts#L152-L173
[move]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.actions.ts#L69-L85
[convert]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L117-L148
[del]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L150-L198
[client-conflicts]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/conflict-detection.service.ts#L65-L103
[narrow]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/conflict-bulk-preservation.service.ts#L50-L118
[recover]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/conflict-resolution.service.ts#L524-L585
[one]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.util.ts#L319-L387
[many]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-crud.reducer.ts#L484-L568
[archive-reducer]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.ts#L645-L653
[archive-creator]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L200-L215
[archive-ids]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L46-L86
[dev-error]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/dev-error.ts#L12-L24
[prescan]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/bulk-archive-filter.util.ts#L327-L385
[bulk]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/bulk-hydration.meta-reducer.ts#L180-L252
[single-crud]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-crud.reducer.ts#L452-L482
[times]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.util.ts#L389-L427
[strip]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/operation-log-upload.service.ts#L805-L816
[levels]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/ARCHITECTURE-DECISIONS.md#L610-L630
[plugin-types]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/plugin-api/src/types.ts#L1106-L1150
[bridge]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/plugin-bridge.service.ts#L1297-L1345
[batch]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L557-L572
[promotion]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-batch-update.reducer.ts#L206-L259
[creation]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-batch-update.reducer.ts#L137-L176
[roots]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/validate-and-fix-data-consistency-after-batch-update.ts#L92-L121
[registry]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/meta-reducer-registry.ts#L114-L166
[move-reducer]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.ts#L402-L471
[convert-reducer]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-crud.reducer.ts#L317-L390
[add-reducer]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.ts#L512-L568
[change]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/sync-core/src/operation.types.ts#L189-L212
[tombstone]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/validation/validate-operation-payload.ts#L506-L517
[extract]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-capture.service.ts#L239-L262
[converter]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/operation-converter.util.ts#L278-L308
[deleted-ids]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/collect-deleted-ids.util.ts#L9-L38
[actions]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/core/action-types.enum.ts#L47-L77
[ical]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task.model.ts#L268-L278
[archive-handler]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L242-L264
[archive-write]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/archive.service.ts#L310-L377
[flatten]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.selectors.ts#L60-L77
[archive-actions]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L53-L67
[archive-local]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/task-archive.service.ts#L254-L298
[trash]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/recently-deleted/recently-deleted.service.ts#L30-L40
[trash-snapshot]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/recently-deleted/recently-deleted.service.ts#L228-L261
[batch-delete]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-batch-update.reducer.ts#L262-L329
[orphans]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/validate-and-fix-data-consistency-after-batch-update.ts#L280-L334
[project-tasks]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.ts#L212-L220
[project-meta]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/section-shared.reducer.ts#L661-L683
[enrich]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-helpers.ts#L438-L470
[project]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/project-shared.reducer.ts#L193-L236
[project-archive]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L418-L433
[tag]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/tag-shared.reducer.ts#L103-L165
