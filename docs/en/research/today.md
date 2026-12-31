# Today: automatic planning by deadline and card reordering

[Русский](../../ru/research/today.md) · [Documentation](../README.md)

Verified against [SP 20.4.0,
`6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8).
[`TODAY.taskIds` stores the
order](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/work-context/store/work-context.selectors.ts#L31-L121).
Visibility depends on `dueDay` or `dueWithTime` and the parent. `TODAY` is not added to
`task.tagIds`. The saved order may contain hidden positions.

## Journal Contract

| Creator | Metadata | `actionPayload` |
|---|---|---|
| [`[Task Shared] planDeadlineTasksForToday`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L374-L387) | `TASK / UPD`, `entityIds = taskIds` | `{taskIds, today, startOfNextDayDiffMs}` |
| [`[Task Shared] moveTaskInTodayTagList`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L543-L555) | `TASK / MOV`, **`[toTaskId, fromTaskId]`** | `{toTaskId, fromTaskId}`; only replay |
| [`[WorkContextMeta] Move Task in Today`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/work-context/store/work-context-meta.actions.ts#L14-L32) | `TAG / MOV`, `entityId = "TODAY"` | `{taskId, afterTaskId, workContextType: "TAG", workContextId: "TODAY", src: "UNDONE", target: "UNDONE"}` |

Both Task Shared `meta.isBulk: true`.
[Capture](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L262-L346)
takes the first ID as `entityId`, excludes `type` and `meta`, and writes
`{actionPayload, entityChanges: []}`.
[Server](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L695-L706)
may [omit the
list](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-download.service.ts#L75-L85)
for a single ID. [SP maps a set of IDs to the decrypted
body](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/verify-decrypted-op-integrity.ts#L326-L408).
[`applyToday`](../../../src/today.ts) also requires exact ordering, uniqueness, 1–1000 IDs, and a
strict schema. Unknown tasks, archived IDs, duplicates, or missing entries in the saved order
block the step. The state is verified through `validate`, and the full root after
`vendor/reducers.js` is derived independently. On divergence or exclusion, `REDUCER` is
returned without operation content.

## Deadline

[TaskDueEffects](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task-due.effects.ts#L158-L300)
can dispatch the regular `planTasksForToday` first at day rollover, followed by a separate
`planDeadlineTasksForToday`. Replay uses only the supplied IDs, ISO day and
[offset](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/start-of-next-day.util.ts#L60-L86)
(00:00–23:59, in milliseconds at minute precision). A timestamp maps to a day [after
subtracting the offset in the process
TZ](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/get-db-date-str.ts#L9-L21).
The replay clock, `op.timestamp` and current settings cannot substitute for the writer’s
context.

[Meta-reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-deadline.reducer.ts#L260-L269)
stably processes parents before children. [Solution per
task](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/util/get-deadline-auto-plan-fields.ts#L63-L135):

- A completed task, a different deadline, a future plan, or a child of an already existing
  parent task scheduled for this day remains unchanged.
- When an active plan is in effect for this day, only the missing position is restored. New
  IDs [are added one by one to the
  beginning](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-deadline.reducer.ts#L30-L95).
- For an unscheduled task or an overdue plan, `dueDay` changes and the ID is removed [from
  every Planner
  day](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-helpers.ts#L482-L512).
  Empty days remain. An overdue timed plan clears `dueWithTime` and `remindAt` but preserves
  the deadline fields. This requires valid `planner.days`.

[Local cleanup of expired
entries](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task-due.effects.ts#L109-L156)
is not synchronized. [Order restoration via
`updateTag`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.effects.ts#L168-L278)
is protected by `skipDuringSyncWindow()`; the module does not create such a separate entry.
The narrowed [SP
package](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/preserve-partial-bulk-plan.util.ts#L178-L210)
after a conflict is verified as a standalone operation. Conflict resolution is not included in
replay.

## Reordering and integration

Old
[MOV](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-scheduling.reducer.ts#L301-L322)
sets `fromTaskId` **before** `toTaskId`. Current
[Planner](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/planner/planner-day/planner-day.component.ts#L224-L263)
uses [tag
reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.reducer.ts#L225-L259):
**after** `afterTaskId`, `null` — at the beginning. Different existing positions of the card
and anchor are required. Only the reordering of `TODAY.taskIds` is checked, including hidden
positions; visibility for the current date is not computed during replay. Tasks, sections,
project, backlog, and Planner remain unchanged. [Effects of status
change](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task-related-model.effects.ts#L90-L135)
listen to `LOCAL_ACTIONS` and do not trigger on `UNDONE → UNDONE`.

For [registry](../../../src/state.ts): `if (isToday(op)) return applyToday(s, op, payload);`
until `applyOrdering`. `todayTypes` contains only two Task Shared; `isToday` additionally
distinguishes `TAG/TODAY` and the corresponding `PROJECT` MOV.
`reorderToday(state, taskId, afterTaskId)` prepares a `Change` with ID `TODAY` and verifies it
locally. Both cards must be open primary tasks of active projects on the current logical day,
without time, reminder, and Today section. Markers `SP-TEST-`, missing positions, and
unchanged order are rejected.

## Checks

[`test/today.test.ts`](../../../test/today.test.ts): 12 checks, including a retry, day boundary,
tree, preservation of unrelated slices and rejection of a partial result. A separate in-memory
Node build from the pinned checkout used the original creators, section/scheduling/deadline
meta-reducers and five feature reducers (tasks, projects, tag, planner, section). Full states
matched on seven steps: batch, retry, single plan, two legacy MOV actions, the new MOV after
an anchor and at the start. Independent SP Web verification requires comparing the journal,
raw order and visible cards, dates, reminders, sections and Planner after sync and cold start.
## Incoming order recovery in beta

In SP 20.4.0 [replay of
TODAY](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.effects.ts)
may send `[Tag] Update Tag` with a single change to `taskIds`. `tagAdapter.updateOne` changes
the order without altering task dates. In [replay](../../../src/state.ts) only TODAY with unique
existing tasks is allowed. Arbitrary replacement of relationships for other tags is rejected.
Regression: [secondary reducers](../../../test/queries.test.ts).
