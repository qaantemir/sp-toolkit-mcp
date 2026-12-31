# Incoming `[Task Shared] applyShortSyntax`

[Русский](../../ru/research/short-syntax.md) · [Documentation](../README.md)

Partial replay for [SP 20.4.0,
`6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8).
[`applyShortSyntax`](../../../src/short-syntax.ts) receives the title parsing result. Re-parsing
the text could select a different "tomorrow", language, settings, or ID.

## From task title to journal

- [ShortSyntaxEffects](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/short-syntax.effects.ts#L63-L149)
  listens to local `addTask`, `addSubTask`, and `updateTask` actions containing only `title`,
  takes into account `isIgnoreShortSyntax`, and reads the task **after** the original action.
  When creating, tags are merged; during editing, they may be replaced. [Next
  action](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/short-syntax.effects.ts#L180-L315)
  already contains the changes, target move, and plan. Before absolute time recording, SP
  resets the accumulated delta. [Creation of new
  tags](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/short-syntax.effects.ts#L324-L368)
  after confirmation — separate operations.
- [Creator](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L610-L640):
  `isPersistent: true`, `TASK / UPD`, `entityId = task.id`, even when the project changes in
  the tree.
  [Capture](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L262-L346)
  excludes `type` and `meta`, writes `{actionPayload, entityChanges: []}`. [Delta time
  exception](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-capture.service.ts#L239-L262)
  does not apply here. `entityIds` are exactly `[task.id]` or absent [after server
  delivery](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-download.service.ts#L75-L85).
- `actionPayload`: mandatory `task` and `taskChanges`; optional `targetProjectId`,
  `schedulingInfo`, `isAddToBottom`, `isIndirectDateChange`, and a pair of plan fields. The
  copy of `task` must match the active task, including title, tree structure, tags, days, and
  attachments. Exceptions: omitted top-level JSON fields `undefined` and [local label
  `modified` from the previous
  `updateTask`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-crud.reducer.ts#L979-L997).
  The copy does not replace the entity. Missing target, outdated relationships, empty action,
  and unknown change fields block the step.
- [Converter](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/operation-converter.util.ts#L403-L429)
  sets `meta.isRemote: true`.
  [LOCAL_ACTIONS](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/local-actions.token.ts#L12-L38)
  does not re-run effects for
  [calendar](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/calendar-integration/time-block/time-block-sync.effects.ts#L98-L138)
  and [issue
  sync](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/issue/two-way-sync/issue-two-way-sync.effects.ts#L245-L306).
  Actions are not present in the [archive handler
  list](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L53-L67).

## What does replay check?

In [registry
order](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/meta-reducer-registry.ts#L138-L166),
the deadline (phase 4) runs first, then [short
syntax](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/short-syntax-shared.reducer.ts#L64-L172)
(phase 7). One action is passed to `reduce` on an isolated copy. Before that, `validate`
checks the original and computed state, including sections and archives. The entire NgRx root
is compared, including immutable state slices and exact positions. Partial application,
unauthorized edit, or exclusion results in `REDUCER` without payload.

- Accept a nonempty `title`, numeric `priority` 1–3, ordinary `tagIds` without duplicates and
  new [URL
  attachments](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/short-syntax.ts#L1707-L1758).
  All attachments must be simple [HTTPS LINK](../../../src/attachments.ts) entries with unique
  IDs and paths. The old list must be an exact prefix of the new one. Tasks with `issueId` may
  have the import flag `isIndirectDateChange: true`; they do not support priority, deadline,
  attachment or move changes here.
- [Move](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/short-syntax-shared.reducer.ts#L174-L221)
  excludes the root from the main list or backlog and adds it to another project's main list,
  changing the `projectId` of its children. For subtasks separately linked to an issue or
  recurrence, and for moves involving orphaned sections, we do not accept such operations. The
  `isAddToBottom` flag sets the position of the new task. Without this flag, the project
  receives the task at the end; [new
  tags](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-helpers.ts#L78-L123)
  and the Planner day are placed at the beginning. Existing tags do not alter the order.
- For a leaf task `timeSpentOnDay` [sets the absolute value for one
  day](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/short-syntax.ts#L1505-L1541).
  Other days are preserved. The parent receives [the
  difference](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.util.ts#L206-L291),
  retaining its own time. The remaining time [for unfinished
  children](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/util/sum-sub-task-time-left.ts#L10-L18)
  is recalculated only if the child has `timeEstimate`. Aggregates are modified directly, and
  overflow is excluded.
- [Deadline](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-deadline.reducer.ts#L212-L240)
  is set for a day or a time, clearing the second field and `deadlineRemindAt`. For
  [auto-plan](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/util/get-deadline-auto-plan-fields.ts#L63-L152),
  the author's `autoPlanToday` and `autoPlanStartOfNextDayDiffMs` must be aligned with the
  deadline. Previous plan, completion, and parent presence in Today are verified. A subsequent
  explicit plan within the same action takes priority.
- [Daily
  plan](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/short-syntax-shared.reducer.ts#L296-L371)
  clears time and reminder, moves the card to Planner or `TODAY.taskIds` (`isAddToTop`),
  without adding `TODAY` to `task.tagIds`. Both the form with `dueDay: null` and `dueWithTime`
  on the same calendar day, `hasPlannedTime: false` are allowed. [Plan with
  time](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/short-syntax-shared.reducer.ts#L227-L290)
  changes the order of Today only upon entry/exit. `remindAt: null` or absence of the field
  does not remove the previous reminder; a value set later than the new time is rejected.

**Day boundary.** Unlike the auto-plan, `schedulingInfo` is compared with the local
[`appState`
receiver](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/config/store/global-config.effects.ts#L228-L271).
MCP takes the day once from the process clock, `TZ`, and `globalConfig.misc`, as in
[Planner](../../../src/planning.ts). `op.timestamp` does not override this. During a repeated
cold replay on a different day, the order of Today and Planner may differ. Changes in settings
during a single bulk replay and different client time zones are not verified.

## Evidence and limitations

[16 tests](../../../test/short-syntax.test.ts) passed locally. Separately, in memory from a clean
checkout, the creator, `convertOpToAction`, meta-reducers
section/deadline/planner/short-syntax and feature reducers tasks/projects/tag/planner/section
were built. The full result matched in 11 synthetic cases, including family move, both ends of
lists, auto-plan with explicit plan, child time and HTTPS link.

Two additional trials on pinned `reduce` showed:

1. When an exact time is assigned, the old `dueDay` is cleared, but the existing daily card
   remains in Planner. Such a transition is rejected.
2. When both `targetProjectId` and `isMoveToBacklog: true` are present, the ID appears in the
   main list of the target and in the backlog of the source. The local SP effect sends
   `false`. The request `true` is not supported. For these cases, in SP you can separately
   remove the previous plan, move the task, and assign a time using standard commands.

For connection: `shortSyntaxTypes` and `applyShortSyntax` in `src/state.ts`, `short-syntax` in
`scripts/catalog.mjs`, `shortSyntaxSharedMetaReducer` in the registry build. Independent Web,
cloud, concurrent changes, and client restarts have not been verified. This handler does not
claim conflict resolution on [merge
conflicts](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/conflict-disjoint-merge.util.ts#L99-L141).
