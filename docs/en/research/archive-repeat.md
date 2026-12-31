# Archives and recurrence rules: write and replay requirements

[Русский](../../ru/research/archive-repeat.md) · [Documentation](../README.md)

Verified against [Super Productivity,
`6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app).
Paths below are relative to `src/app`. For the archive, implementation boundaries and local
checks are provided. In [the catalog](operation-catalog.md), matching handler names do not
prove full scenario compatibility.

## Contract

| `actionType` | `entityType` / `opType` / `entityId` | `actionPayload` |
|---|---|---|
| `[Task Shared] moveToArchive` | `TASK` / `UPD` / first root | `{tasks: TaskWithSubTasks[]}` |
| `[Task Shared] restoreTask` | `TASK` / `UPD` / `task.id` | `{task, subTasks: Task[], restoreToToday?: {today, startOfNextDayDiffMs}}` |
| `[Archive] Flush Young to Old` | `ALL` / `BATCH` / none | `{timestamp}` |
| `[Archive] Compress Archive` | `ALL` / `BATCH` / none | `{timestamp, oneYearAgoTimestamp}` |
| `[TaskRepeatCfg][Task] Add TaskRepeatCfg to Task` | `TASK_REPEAT_CFG` / `CRT` / `taskRepeatCfg.id` | `{taskId, taskRepeatCfg, startTime?: string, remindAt?: string}` |
| `[Task Shared] deleteTaskRepeatCfg` | `TASK_REPEAT_CFG` / `DEL` / `taskRepeatCfgId` | `{taskRepeatCfgId}` |

Sources: [shared
actions](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L204-L263)
and lines 47–85, 600–609; [repeat
actions](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.actions.ts#L8-L25).
For archive, even one root — `isBulk: true` in meta. According to
[`collectArchivedTaskEntityIds`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L46-L86)
and [operation
capture](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L297-L346)
`entityId` — the first root, `entityIds` — first the roots, then children without duplicates.
Restore — a single UPD with the root ID, not `restoreDeletedTask`. In both cases
`entityChanges: []`. In [implementation](../../../src/archive.ts) one root, up to 999 children,
mandatory full list of IDs for tree transfer. Old operations without child IDs and bulk
transfers of multiple roots are rejected: an incomplete list does not protect against
concurrent child edits. For `ALL` IDs are not specified.

## Archiving and restoring tasks

1. `archive_task` and `restore_task` take the root ID. Snapshots are collected from the full
   state in the order of `subTaskIds`, including `subTasks: []` for a leaf task during move.
   Reverse `parentId` checks, project consistency, uniqueness of IDs across active/young/old,
   daily sums, and total per task are performed. The root must be fully completed with
   `doneOn`; child tasks may be open. The entire group must reside in one state slice. A
   marker in any task blocks writing. During replay, all snapshot fields are compared except
   valid `modified`: NgRx sets them locally. The result retains the sender’s timestamps.
   Cleaned fields with value `undefined` in NgRx are not included in the snapshot, as in JSON
   transmission. The active schedule still blocks moves.
2. `features/tasks/store/task.reducer.ts:645` and `root-store/meta/task-shared-meta-reducers/`
   (`task-shared-lifecycle.reducer.ts:38–55`, `section-shared.reducer.ts:396–443`) remove
   active tasks and clean up references across all projects, tags, and sections.
   [Lifecycle](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-lifecycle.reducer.ts#L38-L228)
   takes into account even children with reverse references that are missing from the payload.
   Therefore, inconsistent trees, foreign references, current timer, section membership,
   scheduler or Today, schedule, reminders, deadlines, recurrence bindings, integrations, and
   non-empty attachments block the operation. Bidirectional tag links, notes, priorities,
   ratings, and `timeSpentOnDay` are supported. Re-aggregating child time with parent is not
   possible.
3. [ArchiveOperationHandler](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L251-L281):
   [local
   SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task-archive-orchestrator.service.ts#L112-L130)
   writes the archive before dispatch; on remote, after reducers, the entire batch discards
   already missing tags and calls `writeTasksToArchiveForRemoteSync`. In MCP, a missing tag or
   conflicting edit of relationships blocks replay.
   [ArchiveService](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/archive.service.ts#L327-L378)
   expands the tree, replaces young entries, and redistributes the **shared** `timeTracking`
   by logical day through `sortTimeTrackingDataToArchiveYoung`. Only empty active
   `timeTracking: {project:{}, tag:{}}` is accepted: the receiver's day is not transmitted.
   This is not a restriction on task times.
   [`flattenTasks`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.selectors.ts#L60-L77)
   preserves nested snapshots at the parent and creates separate rows for children with
   `subTasks: []`. IDs of young archive entries are sorted. Lines 27–65 of the service:
   `_hideSubTasksMode` is cleared, an open child remains open without `doneOn`, a completed
   one without a tag receives `doneOn` from the parent.
4. Restore removes from the archive `[task.id, ...task.subTaskIds]`, not individual `subTasks`
   IDs. The source of children comes from separate entities of the young or old archive. The
   root is opened without `doneOn` at the end of `project.taskIds`, even when moved from
   backlog. Tags receive the root and child IDs in tree order, without altering the order of
   other tasks. Archive sessions remain in the archive. Unlike SP, if a project is deleted or
   inactive, outdated tags, or an already active root are present, the operation is rejected.
   MCP sends a variant without Today. For incoming [restoration from
   Web](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/restore-archived-task.service.ts#L71-L88),
   there must be a match between `task.dueDay` and `restoreToToday.today`. The original
   scheduling reducer places the root at the beginning of Today.

## Moving tasks between archives and compressing them

Both
[actions](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/store/archive.actions.ts#L29-L60)
are supported only for the incoming journal. The [SP
Handler](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L359-L416)
performs a flush based on the `timestamp` event: strictly older than 21 days, children
together with the parent, migration of all sessions, update of `lastTimeTrackingFlush` in both
archives. MCP does not trigger a flush based on its own clock.

When
[compressing](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/archive-compression.service.ts#L79-L185),
individual child entities of **any age** are removed and `subTaskIds` are cleared. The
parent's time already includes their contribution. The upstream nested cache `subTasks` is
left untouched: it is not a source of children during recovery. Parental totals are preserved,
but detail regarding children and their tags is lost. Worklog MCP only considers leaf tasks:
if a parent had its own time exceeding the sum of its children's times, after compression,
that time will still be included in the project statistics. Only for
`(doneOn || 0) < oneYearAgoTimestamp` are non-empty `notes`, `issueProviderId`,
`issueWasUpdated`, `issueLastUpdated`, `issueAttachmentNr`, `issuePoints`, and
`issueTimeTracked` fields removed. `issueId`, `issueType`, `issueLastSyncedValues`, root
order, sessions, and archive labels are preserved. The provided threshold is used (in the [SP
dialog](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/dialog-archive-compression/dialog-archive-compression.component.ts#L98-L105)
this is `timestamp − 365 days`). Before publishing both state slices, relationships and time
coverage of children by parent totals are verified on a daily basis. To initiate irreversible
compression, use the original SP dialog.

## Archive Verification

`node_modules/.bin/vitest run test/archive.test.ts`: 12/12. Among other things: creation of
two children and recording 1000 + 2000 ms via commands and reducers, move and return of 3000
ms, schedule removal of a child prior to move; three children with different statuses and
shared tags, both archives, Today, compressed recurrence, snapshot replacement, split tree,
time undercounting, and rejection without partial changes.

Additionally, on the synthetic `family()` with root in memory Node backlog, JSON states of the
bodies `handleMoveToArchive`, `handleRestoreTask`, `flattenTasks`, `mapTasksToArchiveFormat`,
`replaceTasksInArchive`, and `_compressArchiveData` fixed by SHA are matched with NgRx
adapters from vendor. State slices of tasks, projects, tags, and the new archive align. This
local verification does not check SuperSync delivery, batch races, and independent Web
IndexedDB.

## Recurrence Rule

- `features/task-repeat-cfg/task-repeat-cfg.service.ts:96–129` generates a new nanoid and
  passes the project and full recurrence rule. Verifies the absence of the rule in the task,
  uniqueness of ID, project, tags, and calendar validity.
  `store/task-repeat-cfg.reducer.ts:71–79` adds the rule, and
  `features/tasks/store/task.reducer.ts:657` links the task via `repeatCfgId`.
- [Local
  effects](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.effects.ts#L89-L310)
  are not triggered by remote CRT. The sender must calculate the first instance, update
  `subTaskTemplates`, `lastTaskCreationDay`, `lastTaskCreation`, synchronize `created`,
  deadline, and scheduling. For valid `startTime` and `remindAt` values, use
  `scheduleTaskWithTime` without the second `dueDay`. If no valid day until the end of the
  period exists, preserve the task date. Verify the sequence of additional UPD with the
  client's journal; accept them during replay without re-generation. After partial success,
  re-read the journal by original IDs and do not repeat CRT. Check both generators, DST,
  exceptions, and restart at day boundaries.
- Delete via **shared** DEL. `task-repeat-cfg-shared.reducer.ts:16–51` clears the
  `repeatCfgId` from all active instances; handler:464–473 calls
  `features/archive/task-archive.service.ts:480–504` for archived entries without a new
  dispatch. Verify preservation of tasks themselves and absence of references across all three
  stores. `[TaskRepeatCfg] Delete TaskRepeatCfg` with `{id}` and bulk `{ids}` removes adapter
  records without this full cascade; do not use for cleanup and do not substitute shared DEL
  in place of it.

## Synthetic verification and cleanup (plan, not executed)

1. Isolated local laboratory, two SP and MCP profiles. Fix logical day, original seq, entity
   composition, list order, and time. For the first run, exclude moving foreign history: empty
   historical `timeTracking`. Launch prefix UUID, registry of returned IDs, and operation IDs.
2. Create two independent roots without integrations, timer, or reminders. A complete with a
   known `doneOn`, archive and restore without Today. B create and schedule today, add a
   paused daily rule without time and children; verify the anchor and absence of redundant
   instances. Separately in a one-time local database, verify the tree, old archive,
   historical time, and DEL during active and archived references.
3. Perform bidirectional synchronization between SP ↔ MCP. After each step, verify acceptance,
   journal, independent state of SP after effects, and cold replay. Check for duplicates,
   response loss, concurrent child, foreign reference, incorrect `entityId`, and denial of
   write without permissions.
4. To clear the state, re-read the state and verify the entire cascade according to the
   registry. Only in `read-write` mode with `SP_ALLOW_DESTRUCTIVE_OPERATIONS` remove your
   shared DEL rule, verify disconnection, restore remaining archived roots, and remove your
   tasks via the standard client. Verify the absence of IDs and references, the order of
   remaining tasks, and the total time. If a relationship is unknown, halt the cleanup of the
   affected set and record the leftovers. Do not delete by prefix, do not reset the journal,
   and do not replace the snapshot.
