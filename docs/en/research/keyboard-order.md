# Incoming Keyboard Sorting · SP 20.4.0

[Русский](../../ru/research/keyboard-order.md) · [Documentation](../README.md)

Verified against `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`. [Operation
capture](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L297-L346):
`MOV`, `entityId` and, if provided, `entityIds: [entityId]`; `actionPayload` without `type`
and `meta`, `entityChanges: []`.

| Actions | Metadata and payload | Change |
|---|---|---|
| [`[Task] Move up/down/to top/to bottom`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.actions.ts#L87-L137) | `TASK`, ID child; `{id, parentId}` | [Only `parent.subTaskIds`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.ts#L473-L487), including completed children. |
| [`[WorkContextMeta] Move Task Up/Down/To Top/To Bottom in Today`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/work-context/store/work-context-meta.actions.ts#L34-L108) | `PROJECT` or `TAG`, context ID; `{taskId, workContextType, workContextId, doneTaskIds}` | `taskIds` of the [project](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.reducer.ts#L360-L434) or [tag](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.reducer.ts#L261-L343), including virtual `TODAY`, and of [the context’s section](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/section-shared.reducer.ts#L592-L647) if the task belongs to it. |

[TaskService](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task.service.ts#L631-L799)
puts **unfinished** tasks into `doneTaskIds` in context order. Up/Down can use a [subset of
visible
rows](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/util/get-ids-shown-with-row.ts).
Another source is the [Today column in
Planner](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/planner/planner-task/planner-task.component.ts#L673-L722),
where the list of all untimed rows can include completed tasks. `TODAY` membership is checked
against the [task
date](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/work-context/store/work-context.selectors.ts#L42-L121)
and operation time, accounting for the day boundary in the process TZ. Without `timestamp` the
call uses the day of the task being moved. `planner.days` and `backlogTaskIds` stay unchanged.

[Module](../../../src/keyboard-order.ts) verifies the full result `vendor/reducers.js` against
the expected permutation for each affected list. The order within the section may differ from
the context order. [Moving
up](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/array-move.ts#L40-L78)
without a visible neighbor moves the task to index 0; moving down leaves it in place. If the
target is not present in the stored list, or if foreign or repositioned IDs are found in the
snapshot, the transition is rejected. This prevents [concurrent neighbor
deletion](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/work-context/store/work-context-meta.helper.ts#L127-L189).
Display of third-level rows `nestedUnderId` within the tag context is also not supported. A
repeated MOV by one position is not idempotent: operation deduplication by ID remains at the
journal level.

## Effects and confirmation

[Plugin
hooks](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/plugin-hooks.effects.ts#L287-L380)
use `dispatch: false`. On the writer’s device a [local
effect](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.effects.ts#L539-L626)
can sync subtask templates for a series. [Remote
replay](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/local-actions.token.ts#L9-L38)
does not trigger that effect. A separate
[`[TaskRepeatCfg] Update TaskRepeatCfg`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.actions.ts#L26-L44)
entry is accepted for `TASK_REPEAT_CFG / UPD` with `isAskToUpdateAllTaskInstances: false` and
only `changes.subTaskTemplates`: the nonempty array must match the children of the [latest
occurrence](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/get-newest-repeat-instance.util.ts)
in order, title, notes and estimate. Inheritance must be enabled and automatic updates
allowed. The
[reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.reducer.ts#L79-L89)
changes only the rule.

[Unit](../../../test/keyboard-order.test.ts) verify synthetic transitions. For independent
confirmation, perform all directions in the original SP, including different project and
section orders, tag, Planner Today, and recurring parent. Verify operations, `subTaskIds`,
`taskIds` of context and sections, templates after individual UPD, and integrity of other
state slices after pull and cold start.
