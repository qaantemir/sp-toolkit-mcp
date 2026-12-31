# Incoming TaskRepeatCfg · SP 20.4.0, schema 4

[Русский](../../ru/research/repeat-bulk.md) · [Documentation](../README.md)

Verified against checkout `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`.
[Module](../../../src/repeat-bulk.ts) exports `repeatBulkTypes` and `applyRepeatBulk` for the
dispatcher `apply`. This is a partial replay. [Tests](../../../test/repeat-bulk.test.ts) call the
module directly; independent verification of Web is still needed.

## Journal Contract

For all four actions `entityType: TASK_REPEAT_CFG`. In the table, a prefix `[TaskRepeatCfg] `
is added to the action name. Outside, strictly `{actionPayload, entityChanges: []}`.
[Capture](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L262-L346)
removes `type` and `meta`, including `isBulk`.
[Converter](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/operation-converter.util.ts#L403-L430)
restores the remote action with `isRemote: true`.

| Creator | opType | actionPayload | entityId |
|---|---|---|---|
| [Update multiple TaskRepeatCfgs](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.actions.ts#L46-L58) | UPD | `{ids, changes}` — one general edit | `ids[0]` |
| [Delete TaskRepeatCfg](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.actions.ts#L66-L77) | DEL | `{id}` | `id` |
| [Delete multiple TaskRepeatCfgs](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.actions.ts#L79-L91) | DEL | `{ids}` | `ids[0]` |
| [Delete Single Instance](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.actions.ts#L93-L107) | **UPD** | `{repeatCfgId, dateStr}` | `repeatCfgId` |

`ids` — 1–1000 unique IDs up to 255 characters, all targets must exist. `entityIds` matches
the targets in composition and order. An empty `entityIds` is allowed for a single target:
[the server stores an empty
array](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L678-L706),
and [GET omits the
field](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-download.service.ts#L75-L94).
This applies to bulk operations, including [restricted
DEL](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/conflict-bulk-preservation.service.ts#L139-L189).
Explicit `[]`, skipping parts of targets, duplicates, and mismatches with payload are blocked.
It is not possible to independently shrink the operation or allow a race based on delivery
order.

## Transition Boundaries

- **Shared edit.** The
  [reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.reducer.ts#L79-L104)
  passes `changes` to `adapter.updateMany`. Exactly one field is allowed:
  [`isPaused: boolean`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.reducer.spec.ts#L362-L380)
  or
  [`projectId`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/task-repeat-cfg.service.spec.ts#L289-L304).
  Pausing requires an existing boolean and a valid `resumeOnDay` if present. Unlike single
  UPD, bulk preserves `resumeOnDay` and does not process `clearedFields`. The project must
  exist, be open and not archived. The
  [model](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/task-repeat-cfg.model.ts#L35-L62)
  allows `null`. We accept that only for rules with verified tags, including at least one
  other than `TODAY`. An old `null` example in the [project deletion
  branch](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.reducer.ts#L45-L70)
  is commented out. Generating such a series [depends on the active
  context](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/task-repeat-cfg.service.ts#L672-L689).
  Existing tasks do not move. Other `Partial<TaskRepeatCfg>` values, field combinations and
  clear operations are rejected because there is no evidence for those bulk writes.
- **Both DEL.** The feature reducer removes only rule entries. A single `removeOne` is
  registered twice, and the second call has no effect. Detachment is performed exclusively by
  another action —
  [`[Task Shared] deleteTaskRepeatCfg`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L599-L608)
  with `{taskRepeatCfgId}` via
  [meta-reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-repeat-cfg-shared.reducer.ts#L16-L54)
  and [archive
  handler](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L53-L75).
  Both archives are required, and the absence of `repeatCfgId` must be verified for any target
  in active, young, old, and [nested copies of
  children](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.selectors.ts#L60-L77).
  This is stricter than [SP, which allows outdated archive
  references](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/validation/data-repair.ts#L1161-L1184).
- **Date Exception.** [Old
  reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.reducer.ts#L105-L122)
  appends the calendar `YYYY-MM-DD` to the end of `deletedInstanceDates`. Assume an absent or
  array of unique dates. [Date
  recurrence](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.reducer.spec.ts#L396-L469)
  provides the checked immutable state; absence of a rule results in rejection. Only the list
  is modified: without removing an instance, shifting the cursor, and re-evaluating the
  recipient's schedule by clock time. In the [current
  service](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/task-repeat-cfg.service.ts#L166-L184),
  the entry is skipped via a regular `Update TaskRepeatCfg` with the full list (#11699).

[Replay
effect](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.effects.ts#L322-L337)
listens to a single UPD via
[LOCAL_ACTIONS](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/local-actions.token.ts#L9-L38).
Individual client actions must arrive through the journal. Until state return, the module
compares the entire result of `vendor/reducers.js` against expected `ids`, `entities`, and
unchanged other state slices. Rejection of any target blocks the entire entry.

## Independent Web scenario after integration

1. In a one-time local environment with E2EE and two clean SP profiles of the same revision,
   prepare your synthetic rules with future start times. For DEL, rules must not contain
   instances; retain the control series with a task. Fix the seq, order, and fields of the
   rules, task, and both archives.
2. Call the service
   [methods](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/task-repeat-cfg.service.ts#L119-L164)
   `updateTaskRepeatCfgs` and `deleteTaskRepeatCfgsNoTaskCleanup` with one and multiple
   targets. Verify pause with the previous `resumeOnDay` and project change. A regular delete
   button triggers shared DEL. For feature DEL, the original creator from the test producer is
   required. For `Delete Single Instance`, take a synthetic historical entry and a repeat of
   the same date with a different operation ID: the creator is marked as replay-only; this
   entry cannot be obtained from the modern UI.
3. On each seq verify the actual operation, the complete `taskRepeatCfg` in the NgRx of the
   second Web and MCP, exception order, cursor, tasks, projects, tags, and both archives in
   IndexedDB. Repeat after cold start. Independently verify MCP rejection in case of conflict
   between two writers and during DEL with a reference, without cursor advancement. Do not
   consider a single `get_recurrence` check as full state verification.

Locally:
`NODE_TLS_REJECT_UNAUTHORIZED=1 node_modules/.bin/vitest run --no-cache test/repeat-bulk.test.ts`
— 14/14.
