# Super Productivity ↔ SuperSync ↔ MCP feature matrix

[Русский](../ru/features.md) · [Documentation](README.md)

Version for comparison — [Super Productivity 20.4.0][sp],
`6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`, [journal schema — 4][schema]. In the [SP
model][models] **19 state slices**: [17 from NgRx and two archives from IndexedDB][snapshot].
[The 21 protocol entity types][entities] are a separate list: for example, task time is
written as `TASK`, moving between archives is written as `ALL`.

In the [MCP registry][server] **164 tools (52 + 112)**: [49 state queries][queries] and [three
diagnostic queries][devices] by default, plus [95 commands][commands] and [17 composite and
local operations][flows] in `read-write`.

In `read-write` without the [flag][permissions] `SP_ALLOW_DESTRUCTIVE_OPERATIONS=true` there
are **142** tools visible. The flag unlocks an additional **22**, including `set_habit_value`,
`decrement_habit`, `archive_task`, and `cancel_prepared_task`. For the tools available in both
variants, `stop_timer` with `endedAt` and `sync_push`/`sync_now` have their destructive rights
verified separately upon recovery. Three tools are available only in `read-write` and read
local state: `get_active_timer`, `get_pending_operations`, `get_sync_conflicts`.

**Main limitation:** Even with the appropriate command, an unfamiliar delta in the journal
blocks state updates and subsequent commands. For example, MCP accepts
`[Planner] Transfer Task` between future dates, but does not support transfer from the add
panel or to Today. Storing additional snapshot fields in memory does not mean that MCP is
capable of providing, modifying, or replaying their history. See [client checks][client],
[replay dispatcher][state], and [reducer sampling][reducers].

## How to read the statuses

|Status|Reason for specific row|
|---|---|
|IMPLEMENTED AND VERIFIED|Implementation and verification result for the specified scenario is available. It specifies exactly what was compared and where.|
|IMPLEMENTED BUT NOT VERIFIED|Code exists, but there is insufficient evidence of the result for this variant.|
|PARTIAL|Only part of the SP feature works. The row lists limits on reading, writing or replay.|
|NOT IMPLEMENTED|There are corresponding data or operations in SP, but the specified path is not available in MCP.|
|NOT APPLICABLE|The specified action is local to the client, device, or external service. The reason is provided in upstream.|

The status applies to the specified scenario and environment. The alpha.2 registry had **115**
tools. Immediately before adding `reorder_boards` and `rename_board_panel`, it had
**158**. Earlier runs do not verify new parameters, operation formats or delivery fixes.
[Evidence by profile](#what-the-runs-establish).

[Schemas and examples](tools-reference.md) · [tool matrix](tool-matrix.md) · [acceptance
scenarios](e2e-acceptance-matrix.md) · [check journal][progress].

## Tasks, lists and planning

### Task batches in 1.3

Use the current `expectedSeq` and preview with `dryRun:true`. For example:

```json
{"expectedSeq":42,"batchId":"c19aa13c-5683-49e3-8aed-8f669e23743e","dryRun":true,"items":[{"sourceId":"template","projectId":"target","includeSubtasks":true,"copyTags":true}]}
```

- `batch_create_tasks`: each copy starts open. The root comes first, then its
  optional tags, then each child in source order, its notes/estimate update
  (if needed) and its optional tags. No logs, schedules, links or attachments.
  Parent estimates come from the copied children. Use `duplicate_task` for
  the original single-leaf operation.
- `batch_update_tasks`: one entry per distinct ID. Combine leaf fields `title`,
  `notes`, `priority` and `timeEstimate` (ms), or supply exactly one of
  `targetProjectId`, `addTagId`, `removeTagId`, `date` (future `YYYY-MM-DD`).
- `batch_complete_tasks`: pass `includeSubtasks:true` for roots. Completion
  processes children first; `reopen:true` starts with the root. Members already
  in the target state are skipped; a fully unchanged tree returns `CONFLICT`.
- `convert_to_subtask` also accepts regular tags and estimates. Logged time,
  schedules and a second nesting level remain unsupported.
- `archive_task`: `additionalIds` accepts up to 19 other completed roots in
  the same operation. Review all roots, then descendants, total time and global
  `sessionDays` under the [confirmation rules](security.md). Oversized conflict
  footprints are rejected.

The three non-destructive batches preflight up to 20 **writes**. `count`,
`results`, zero-based `failedIndex` and `unattempted` refer to writes, not
input rows. One tag costs one write. Use a fresh `batchId` UUID (required for
copies). Preview does not reserve the ID. After interruption, repeat the same
command and items on the same device with that UUID, current `expectedSeq`
and no `dryRun`. MCP reconciles the pending operation and continues the plan.
A completed ID returns the saved results. Changed inputs or an unrelated
journal advance during a partial batch cause `CONFLICT`. A new UUID starts
new work. Without a UUID there is no saved plan. There is no rollback.

With `batchId`, `steps` maps each write to its zero-based `itemIndex`, `action`
and status (`confirmed`, `unconfirmed` or `unattempted`). `results` contains
the confirmed prefix in that order. Never assume an unconfirmed write failed.

### Project status

|Project state|Command|Result|
|---|---|---|
|Active, including open tasks|`archive_project`|Archived; tasks stay in their lists.|
|Archived but not completed|`unarchive_project`|Active again.|
|Active, no unfinished tasks or subtasks in either list|`complete_project`|Completed and archived.|
|Completed|`reopen_project`|Active again; task statuses unchanged.|

These are ordinary `read-write` commands. Use the project ID and current
`expectedSeq`. Hiding a project affects only the menu. Deletion still requires
an isolated empty project, additional permissions and confirmation.

In 1.2 the unfinished-task check runs before submission and does not lock
other devices. A task added concurrently with project completion may remain
open in the completed project. On `APPLIED_REFRESH`, refresh the project and
both task lists instead of repeating the confirmed operation. Use
`reopen_project` if necessary. Local SuperSync tests covered both orders of
ordinary task creation and project archival or completion. For this adjacent
pair MCP checks the same project and common journal prefix, and compares both
orders to confirm its own write. This does not cover arbitrary chains of
concurrent changes.

|Feature and tools|Status|What is confirmed and where the boundary lies|
|---|---|---|
|`task`, `project`, `tag`: `list_tasks`, `list_projects`, `list_tags`|IMPLEMENTED AND VERIFIED|[Web][web] compared fixture IDs, entity order and titles with `list_*`. This does not cover sidebar order or every filter.|
|`get_task`, `search_tasks`, `get_inbox`, `get_project`, `get_project_tasks`, `get_project_backlog`, `get_tag`, `get_tasks_by_tag`|IMPLEMENTED AND VERIFIED|[Synthetic responses][qtest], [Inbox order and transition to backlog][domains]. Search by task title and text; main and backlog are separate. For `TODAY` the `get_tasks_by_tag` request takes into account the date, while the `list_tasks` filter checks `tagIds`. Full verification of virtual tags and fields against UI was not performed.|
|`create_task`, `update_task`, `complete_task`, `reopen_task`, `duplicate_task`|IMPLEMENTED AND VERIFIED|[Task cycle][cycles], [collections and flows][domains], [reverse renaming in SP Web](cloud-browser.md): title, text, estimation, and leaf task completion. A single task copy within the same project without time history, dates, relationships, and attachments. In `--workspace` verified setting `priority: 3` and resetting via `null`.|
|Other [task fields][task-model] and short syntax|PARTIAL|[Command][commands] changes the title, text, and priority (1–3 or `null`) also for the parent; only the estimate for a leaf task. An incoming `updateTask` with completion without `doneOn` uses the operation time; [basic Web][progress] confirmed the exact value on the latest client. For `wontDoOn`, `nestedUnderId`, `applyShortSyntax`, and undo deletion, requires SP.|
|`set_subtask_visibility`|IMPLEMENTED AND VERIFIED|[Command][commands] for parent with children: `hide-all` → 2, `hide-done` → 1, `show` clears `_hideSubTasksMode`. All three entries verified in the cloud [`--editing --web`][domains], seq 621–623.|
|`create_subtask`, `convert_to_subtask`, `convert_to_main_task`, `move_subtask`|IMPLEMENTED AND VERIFIED|[Web `--extended`][web] and [cloud `--editing`][progress]: two children, reorder by `afterTaskId` (`null` for first), transfer to a different parent with 60 000 ms, then move back. In 1.2 [conversions](../../src/hierarchy.ts) require an open leaf with no schedule, tags, time or estimate in the same project. One level of nesting.|
|`move_task`, `reorder_tasks`, completion of tree|PARTIAL|[Web][web] verified moving a leaf and ordering in Inbox. `reorder_tasks` moves an open root without children to the main list outside sections. `move_task` has a `dryRun`; moving a tree between projects with parallel edit of child checked in [Compose][races]. `complete_task` requires completed children; `reopen_task` does not change their status.|
|Keyboard shortcuts incoming|IMPLEMENTED AND VERIFIED|[Web `--keyboard`][web] → MCP: `Up`, `Down`, `ToTop`, `ToBottom` for two open rows in each of three lists: children of one parent, `PROJECT` (Inbox), `TAG` (`TODAY`). 12 shortcuts, cold stdio on seq 15. Original creators are invoked via store. [Sections, filters, regular tag and separate template update](research/keyboard-order.md) were not verified in this run.|
|`delete_task`: leaf and `dryRun`|IMPLEMENTED AND VERIFIED|[Previous cycles][domains] and [laboratory][lab]: single `deleteTask`, preview with `affectedIds` and time. Removal requires an exact title and separate permission. Scheduling, deadlines, tags, non-empty notes and attachments, recurrences, and tracker links are excluded. Time is deleted together with the task.|
|`delete_task`: tree and concurrency|PARTIAL|[Command][commands] requires ordered pairs of ID/title for all children (up to 100). A single [`deleteTasks`][delete-many] declares `entityIds` for root and children. `--editing --web` seq 635 and `--archive-tree --web` seq 686 confirmed deletion. For a leaf and tree [race with a new child](security.md#deletion-race) remains a critical concurrency constraint.|
|`batch_create_tasks`, `batch_update_tasks`, `batch_complete_tasks`, `batch_delete_tasks`|IMPLEMENTED AND VERIFIED|[Two entries and dry-run][domains]; [second POST of three failed][lab], retry, replay by original ID, third not sent. In 1.2 update modifies only titles. See the 1.3 changes above.|
|`create_project`, `update_project`, `delete_project`|PARTIAL|[Projects](../../src/projects.ts): creation with backlog option, renaming except for Inbox. Deletion requires an empty isolated project, standard settings and exact title; the command sends `projectDeleteWins`. Active sessions are deleted only upon confirmation of all dates via `sessionDates` ([`--workspace`][domains]). Formatting and cascade operations — in SP.|
|`archive_project`, `unarchive_project`, `complete_project`, `reopen_project`|PARTIAL|Starting with 1.2, archive and restore preserve task membership, backlog and notes. Completion also archives and requires all active-store tasks including children and backlog to be done at validation time. Reopen a completed project with `reopen_project`; its tasks stay done. No task cascade or server-side lock. Inbox excluded. In 1.1.0 these commands require empty isolated projects.|
|`set_project_hidden` and renaming a non-empty project|IMPLEMENTED AND VERIFIED|Hiding and returning to the menu toggle the `isHiddenFromMenu` flag of a non-archived project, except Inbox. [Local Web](../../test/backlog.mjs) with two tasks confirmed both renaming and menu switching.|
|`move_all_from_backlog`|IMPLEMENTED AND VERIFIED|[Local Web `--backlog`](../../test/backlog.mjs): move two tasks back to the main queue while preserving order. Requires exact match of the complete ordered list. [Incoming variants](research/backlog-transfer.md).|
|`move_to_backlog`, `remove_from_backlog`, `reorder_backlog`|IMPLEMENTED AND VERIFIED|[Membership](../../test/planning.test.ts), `--collections`: an open standalone task moves between lists without changing the project. A backlog must be enabled for entry. [Web and cloud `--backlog`][progress]: two orders of two tasks, [position](../../src/backlog.ts) after `afterTaskId` or at the beginning (`null`). These checks do not cover manual incoming moves and full list moves.|
|`create_tag`, `update_tag`, `delete_tag`, `add_tag_to_task`, `remove_tag_from_task`|PARTIAL|[Tags](../../src/tags.ts), [cycles][domains]: regular tag, renaming, mutual relationships with tasks and subtasks. Removal requires exact name and absence of references, including archived and nested copies. No cascade, bulk removal, editing of system tags or advanced settings.|
|`menuTree`: `reorder_projects`, `reorder_tags`|PARTIAL|[Web][web] and cloud confirmed reordering in flat menu. [Code](../../src/menu.ts) allows elements within a folder, without moving between folders ([modular scenario](../../test/ordering.test.ts)). Missing projects can be added to the root; tags must already exist.|
|`list_menu`, `create_menu_folder`, `move_menu_item`, `rename_menu_folder`, `delete_menu_folder`|IMPLEMENTED AND VERIFIED|[Web and cloud `--folders`][progress]: traversal with `parentId`, nested project and tag folders, renaming, moving a tag into a folder and back to the root, deleting empty folders by exact name. Web compared the full menu; the cloud run checked the original set after a cold read. [Code](../../src/menu.ts) requires a fresh UUID v4 for a folder. This cycle did not verify moving a project.|
|`planner`: `get_today`, `get_overdue`, `get_upcoming`, `get_planner`|PARTIAL|[Dates and DST][qtest]: logical day according to the process's `TZ` and SP offset; inclusive range. Overdue and upcoming — open tasks. Only existing tasks with a date, without virtual instances of recurrences and calendar events. [Web][web] verifies the order of tasks for a single day with untimed tasks.|
|`plan_for_today`, `remove_from_today`, `plan_for_day`, `reorder_planner`|PARTIAL|[Planner](../../src/planning.ts) and [cycles][domains]: Today for a standalone unplanned task, removal via `unscheduleTask`, future day without time and reordering within it. The incoming `removeTasksFromTodayTag` removes the position but preserves the date ([unit][qtest]). No arbitrary drag-and-drop between lists.|
|`reorder_today`|IMPLEMENTED AND VERIFIED|[Compose `extended`][domains]: two open tasks on the current logical day are swapped. Removing them from Today restores the original list. [Boundaries](research/today.md): root tasks without time or section binding.|
|`transfer_planner_task`|IMPLEMENTED AND VERIFIED|[Web `--extras`][progress] and cloud `--planner --web`: [move](../../test/planner-transfer.mjs) between two future days after the first card, verification of date and order after `rebuild`. [Constraints](../../src/planner-transfer.ts): open root without children, schedule time, reminders, recurrence, and issue; `targetIndex` is counted from zero based on the saved list.|
|`schedule_task`, `reschedule_task`, `unschedule_task`, `set_reminder`, `remove_reminder`|PARTIAL|[Web][web], [editing and collections][domains]: scheduling a leaf task for a future time, moving without an existing reminder, cancellation, `remindAt` for individual task with time and removal of reminder without cancelling the schedule. `unschedule_task` removes both the schedule and the reminder, without affecting the schedule of children.|
|`set_deadline`, `remove_deadline`, `clear_deadline_reminder`, `list_reminders`|PARTIAL|[Cycles][domains]: deadline by day or by time in ms. In the second case, `deadlineRemindAt` can be set no later than the deadline (`--workspace`). In Web, `--extras` removes the reminder while preserving the deadline. `get_task` returns both reminder fields; [list][integrations] shows `schedule` and `deadline` of open tasks in non-archived projects. Delivery is performed by the device.|
|`note`: `list_notes`, `get_note`, `search_notes`, `create_note`, `update_note`, `move_note`, `delete_note`, `pin_note`, `unpin_note`, `reorder_notes`|PARTIAL|[Note cycle][cycles], [Web][web], [clients](clients.md): metadata, search, text, project `noteIds`, pinning. Without `projectId` the list follows `note.ids`, with ID — by project, with `null` — by `todayOrder`. Reordering sets the full order of a project or Today. Deletion is possible only for unblocked, unpinned project notes or Today-only notes. Color and image management are not supported; project deletion race condition is not resolved.|
|Note only in Today, blocking and moving|IMPLEMENTED AND VERIFIED|[`--extras`][domains] locally and with cloud Web: creation with `projectId:null`, blocking and individual unblocking, moving to Inbox with preservation of pinning, unpinning, and deletion. This does not include verification of arbitrary reordering of multiple notes in Today.|

## Recurrences, habits, time and archives

|Feature and tools|Status|Evidence, limitations, and alternatives|
|---|---|---|
|`taskRepeatCfg`: `list_recurring_tasks`, `get_recurrence`, `create_recurrence`, `update_recurrence`, `pause_recurrence`, `resume_recurrence`, `skip_occurrence`, `delete_recurrence`|PARTIAL|[Rule][repeat] is created on pause from an open main task with a date, no time, and no children. For future copies, a pair `startTime`/`remindAt` can be set, the last day, deadline shift, and up to 16 subtask templates. Edit on pause — title and interval. In [domains][domains] verified intervals 2 → 3, continuation without filling gaps, exclusion of future days, and deletion of paused rules with task unbinding. `get_recurrence` returns a subset of [SP fields][rule-model], without the actual templates.|
|Daily instance and cursor series reception|IMPLEMENTED AND VERIFIED|[Exclusive writer][producer] and [Web][web], seq 27–28: first `addTask` with deterministic ID, then `Update TaskRepeatCfg` with `lastTaskCreationDay`. For `skip_occurrence`, the original day in active, young, and old is verified: moving a task does not change it; an old ID without a valid `created` results in `UNSUPPORTED` ([tests][rtest]).|
|`generate_occurrence`: `DAILY` and `WEEKLY`|IMPLEMENTED AND VERIFIED|[Cloud `--domains`][progress]: one instance after a skip; retry added no entry. [Web and cloud `--calendar`][domains]: `dryRun`, then six operations — root, section, schedule (14:30, reminder 15 minutes before), two children and cursor. Verified deadline two days later, order, estimates totaling 90 000 ms and retry without writing. [Generation][flows] is not atomic: after `partial` check the queue, IDs and state.|
|Other calendar variants|PARTIAL|[Unit tests][rtest] in `America/New_York` and `Asia/Tokyo` — [14/14][progress] each. Local Web `--calendar-edges` verified eight MCP instances: January 31 to February 28/29 and back to March 31, February 29, 2032 through three ordinary years to February 29, 2036. Automatic generation runs in [SP][generator].|
|Generation from completion `repeatFromCompletionDate`|IMPLEMENTED AND VERIFIED|[Local Web](testing.md#recurrence-after-completion): SP completes the previous instance, MCP receives a new start date and creates one task via explicit `generate_occurrence` two days later. Generation is blocked if unfinished instances exist in active tasks or archives. `--mcp-completion` up to seq 28: `complete_task` completes the associated leaf task. Calendar is preserved upon one `waitForCompletion` (D+6); upon move, it is saved at D+2. Old non-standard bindings are not verified in Web.|
|`simpleCounter`: `list_habits`, `get_habit`, `get_habit_history`, `create_habit`, `update_habit`, `delete_habit`, `set_habit_value`, `increment_habit`, `decrement_habit`|PARTIAL|[Counters](../../src/habits.ts) include disabled ones; there is no separate entity `HABIT`. [Cloud `--habits --web`][domains]: for `ClickCounter` creation, renaming, daily value 2 → 3 → 2, and deletion have been verified. For clicks and completed counts ±1, it sends the absolute value. There is no coordination of concurrent replacements, sorting commands, and the device-running timer.|
|`StopWatch`, `add_habit_time`, `RepeatedCountdownReminder` and streak settings|IMPLEMENTED AND VERIFIED|[Cycle](../../test/habits.mjs) in local `--extras` and cloud `--habits --web`: stopwatch 60 000 + 1 234 ms, disabling the counter and changing the goal to `weekly-frequency` / `avoid`; one countdown, duration changed from 300 000 to 600 000 ms, streaks disabled without losing history. `add_habit_time` accepts a positive delta up to one day for stopwatches only.|
|`get_habit_streak`: weekly frequency and `avoid`|IMPLEMENTED AND VERIFIED|[Cycle](../../test/habits.mjs) `--habits` up to seq 16: at a frequency of 3 and exceeding the limit only on the first day, the number of clean days equals the calendar difference to logical today minus one. Settings and history have been verified against NgRx; the count has been checked arithmetically, not via the interface. When habit series are disabled, [request][qtest] returns 0.|
|`get_time_spent`, `get_worklog`, `get_daily_stats`, `get_project_stats`, `get_tag_stats`|PARTIAL|[Requests][queries] and [tests][qtest]: accumulated sum of active task; reports summarize `timeSpentOnDay` leaf entries from active and both archives. Parent's own remainder is not added. Project and explicit tag are taken based on current relationships, not on the date of entry. Histories of deleted objects and SP exports are not available. Daily work data is requested separately.|
|`add_time_spent`, `remove_time_spent`|IMPLEMENTED AND VERIFIED|[Web][web] and [cloud cycles][progress]: daily leaf task balance. [SP rejected a negative `Sync time spent`][progress]. Addition uses a positive delta, subtraction uses a positive duration via `Remove time spent`.|
|`update_worklog`, `round_time_spent`|IMPLEMENTED AND VERIFIED|[Corrections](../../src/worklog.ts) replace a leaf task’s `timeSpentOnDay` map via `updateTask`; zero removes the day. A standalone task uses [`RoundTimeSpentForDay`][round], a child uses map replacement to preserve the parent’s own time. `--editing --web` seq 640–642, [Compose][races] with concurrent addition.|
|`start_timer`, `get_active_timer`, `stop_timer`, `cancel_timer`|IMPLEMENTED AND VERIFIED|[Local session][flows], [SQLite](../../test/outbox.test.ts), [timer][domains]: one encrypted device timer. Stopping records up to 24 hours from the start of the day; cancellation discards the session. When an active timer exists in Compose, deletion, its batch preview, and adding a child are rejected. Another writer does not see the local session.|
|`timeTracking`: `get_work_sessions`, `update_work_session`|PARTIAL|[Daily data `s/e/b/bt`][sessions] of a project or tag: start, end, number and duration of breaks. [Reading](../../src/sessions.ts) distinguishes `active`, `young` and `old`; editing is allowed only in the active state slice, if dates are not present in archives. In Web and cloud `--workspace` is validated for the project and break duration changes from 60 000 to 120 000 ms. These are separate context data, not work intervals per task.|
|`archiveYoung`, `archiveOld`: `list_archived_tasks`, `get_archived_task`, `search_archive`, `archive_task`, `restore_task`|PARTIAL|[Archive][archive], [tests][atest], [domains][domains]: reading both stores, search by title. Confirmation of moving completed leaf tasks with `doneOn` to young and returning open with 60 000 ms. Return from both levels — to the end of the main list.|
|Tree archiving and restoration, incoming `restoreToToday`|PARTIAL|[Archive][archive]: `dryRun`, up to 20 completed roots in 1.3 (one in 1.2), 1,000 IDs including children, standard tags and daily summaries. Attachments, recurrences, schedules, and section or Planner relationships are excluded. Restore one root at a time; only the root is reopened. `restoreToToday` is incoming only ([module tests][atest]). [Earlier `--archive-tree`][progress]: Web verified IndexedDB at seq 15/16, two children, 180,000 ms, restoration and cleanup, cold seq 22. The single-tree cloud cycle completed with cleanup.|
|`archive_task` with non-empty active `timeTracking`|IMPLEMENTED AND VERIFIED|[SP Effect](research/archive-tracking.md) affects historical days **of all projects and tags**, even those not linked to the task. [Preview][commands] returns `sessionDays` separately from `affectedIds`; for moving, a precise list in the same order (up to 500) and separate permission are required. Only days ending by UTC ≥36 hours before the operation time are allowed, without differing entries in young. `restore_task` does not return sessions. `--archive-tracking` confirmed two contexts in IndexedDB and cold seq 8.|
|Incoming `[Archive] Flush Young to Old`|IMPLEMENTED AND VERIFIED|[Web, IndexedDB][producer]: `ARCHIVE_DB_MATCH 33` — task aged 22 days with 60 000 ms present only in old, both labels updated. Threshold 21 days, time from action. Parent move with children **between archives** and session day merging verified [separately in unit][atest]. No commands for starting flush or self-scheduled service.|
|Incoming `[Archive] Compress Archive`|IMPLEMENTED AND VERIFIED|[Web seq 46](research/archive-compress.md): deletion of note from archived leaf with preservation of 60 000 ms. `--archive-compress-tree` seq 11: two children were removed, parent and worklog preserved for 180 000 ms, IndexedDB and cold replay verified. `--archive-issue` seq 2: service fields were removed, issueId and issueType were preserved. Start of [compression][archive-actions] — in SP.|

## Synchronization, confirmation, and conflicts

|Feature and tools|Status|Evidence and boundary|
|---|---|---|
|`sync_status`, `sync_pull`, `get_schema_version`, `get_last_sync`, `list_devices`|IMPLEMENTED AND VERIFIED|[HTTP](../../test/client.test.ts), [Compose][lab], [devices](../../test/devices.test.ts): cold and incremental reading E2EE, `rebuild` from scratch, cursor and counters. Version 4 — target. `receivedAt` — the time when the server received the last operation, not the last pull from another client. Devices — ID and `lastSeenAt` from `/devices` (up to 100).|
|`validate_state`|PARTIAL|[Checks][state]: ID, mutual consistency of active relationships, hierarchy, main/backlog, `noteIds` and `todayOrder`, daily totals, and uniqueness of tasks across stores. For existing state slices, additional checks are performed on sections, metrics, integration structure, and old reminders. Not all state slices and SP references are verified; the command does not correct data.|
|Snapshot `ALL`, compaction and migrations|PARTIAL|[Client][client], [ADR](architecture.md), [Compose][lab]: cold `SYNC_IMPORT`, snapshots 1–3 → 4 in memory, delta v3 without content changes and cold `REPAIR` v4. For initial seq > 1, `snapshotVectorClock` is required and a gap must be absent. The old `deleteProject`, transformations outside of the case described below as `misc`, and schema newer than 4 are blocked.|
|Cold `BACKUP_IMPORT`|IMPLEMENTED AND VERIFIED|[Two experiences with Compose](research/backup-import.md): cold read and rebuild followed by deltas. The queue of the previous root is preserved without a repeated POST.|
|Root change during incomplete task creation (`REPAIR`)|IMPLEMENTED AND VERIFIED|[Compose][lab], [journal][progress]: two variants with causally related snapshot of the same state. For an unsubmitted task — explicit `rebase_prepared_task`; for accepted task — confirmation without a second POST. After restart, one task on seq 3 in both cases. [Client][client] requires access to the original entry immediately before the snapshot, match of the result, and clock time for confirmation of the accepted operation. In case of lost history, general recovery is not possible.|
|`prepare_task`, `get_pending_operations`, `get_sync_conflicts`, `rebase_prepared_task`, `sync_push`, `sync_now` without ID|IMPLEMENTED AND VERIFIED|[Queue](../../src/outbox.ts), [flows][domains], [Compose][lab]: one encrypted request to device and endpoint. Shift seq by second writer, reject stale submission, move unsubmitted creation with original IDs. POST and control GET connection break, retry and verification by ID, ciphertext, and result. `sync_now` without ID updates only the state and shows the queue.|
|`cancel_prepared_task`, `sync_now` with `operationId`|IMPLEMENTED AND VERIFIED|[Cloud `--flows` with cleanup][progress]: cancellation of an unsent creation by ID with separate authorization, sending of other prepared tasks via `sync_push` and `sync_now`. [Scenario][domains] verifies ID and queue; for `sync_now` with ID there is also a Compose result. Cancellation is not applicable after start of delivery. Comparison of this cycle with cloud Web is not documented.|
|Delayed recurrence after change of another task | IMPLEMENTED AND VERIFIED | [Compose until profile extension][progress]: after change of another task, the initial encrypted request by ID is confirmed. This is a special case of recovery, not resolution of an arbitrary conflict or result of new delivery checks.|
|Delivery, receipt, and clock synchronization details in real SuperSync|IMPLEMENTED BUT NOT VERIFIED|[HTTP test harness for recovery](../../test/recovery.test.ts) — [20/20][progress]. The [client][client] stores the request in case of temporary or unknown rejection, takes into account the time limit `receivedAt + 60 000` ms, and blocks delivery of counters exceeding 100 000 000. During delayed retry, it verifies both application orders up to 20 intermediate operations. A change of clock and `requestId` with previous `operationId` and ciphertext is only possible after a definitive rejection due to independent text edits conflict in `update_task`. Real race conditions and loss of confirmation need verification.|
|Concurrent edits and conflict resolution|PARTIAL|[HTTP](../../test/client.test.ts): differing `title`/`notes` are merged, overlaps are rejected. [Client][client] also allows positive time deltas and certain independent menu changes. [Four Compose races][lab]: deletion against a title or tag assignment in both orders — rejection of the older POST and winner verification. This is not a merge of accepted conflicting branches. `get_sync_conflicts` sees only the local queue. A global LWW does not exist.|
|Race between two MCP writers in Compose|IMPLEMENTED AND VERIFIED|[Scenarios][races] and [results][progress]: two generators of a daily instance, yesterday → today (seq 3 → 5) and today → tomorrow (5 → 7). One creation was accepted; after restart, only the cursor was sent. When moving the tree and editing a child's text in both reception orders, the project, order of children, text, and 60 000 ms matched between two writers and a new client.|
| Two SP Web and MCP | IMPLEMENTED AND VERIFIED | [Local `--multi-web`](multi-web.md): parallel increments of 3 000 + 5 000 + 11 000 ms to one subtask and renaming of different tasks. Relationships, vector clocks, and 19 000 ms have been verified without double counting. After restart and in clean Web C — seq 10, `MULTI_WEB_OK`. This is not a verification of simultaneous field replacement, tree deletion, or cloud removal.|
|`get_server_status`, `list_restore_points`|IMPLEMENTED AND VERIFIED|[Diagnosis][devices], [Compose][lab], cloud `--queries`: journal position, quota, up to 100 snapshot boundaries without descriptions and author IDs. The number of devices does not guarantee exclusive access.|
|Historical E2EE snapshots on the server|NOT APPLICABLE|The [server][routes] cannot replay encrypted deltas. In the lab, GET `/api/sync/restore/3` returned 400 `ENCRYPTED_OPS_NOT_SUPPORTED`. Keep your own SP backups for history. Local replay to arbitrary positions and background subscriptions are not implemented.|
|Check marker of selected account|IMPLEMENTED AND VERIFIED|[Live read](live.md): `search_tasks` and `validate_state`, run in new process. This is a test scenario safeguard, not an MCP tool and not a standalone write resolution.|

At [`APPLIED_REFRESH`](../../src/receipt.ts), the result is already confirmed: verify returned
IDs and re-read the state. For the batch, check `results`, `failedIndex`, and `unattempted`: a
confirmed entry may complete execution with `failedIndex:null`. For generation, verify
`operationIds` and `createdTaskIds`. At `UNCONFIRMED`, first verify the original ID and the
queue. If the action is unknown or the root has changed, preserve the queue and verify the
state in SP. A repeated pull will not add a missing handler. See
[recovery](../../README.md#diagnostics).

## Other state slices and boundaries of SuperSync

For missing operations, an alternative in the original SP is provided. Changes made through SP
may introduce an incompatible delta into the MCP journal. Separate descriptions are given for
[delivery boundaries and replay integrations](research/integrations.md).

|State slice or feature|Status|Reason and available alternative|
|---|---|---|
|`globalConfig`: `get_task_settings`, `update_task_settings`|PARTIAL|[Read and write](../../src/settings.ts) five task settings: default project, Markdown in notes, auto-add to Today, auto-complete parent, priority icon appearance. The day boundary from `misc` is available for reading. Web `--extras` confirmed the toggle of Markdown and restoration of the original value. Templates and sync parameters are not returned; other [settings][config] — in SP.|
|Delta splitting for `misc` settings v1|IMPLEMENTED AND VERIFIED|[Migrate SP][misc] moves part of the fields into `tasks`. [Compose][lab] and [journal][progress]: encrypted snapshot v1 → one delta v1 for `misc` and `tasks` → delta v3 → `REPAIR` v4. Both parts have been verified, cold and incremental reading. The base Web client confirmed the split (`MIGRATED_SETTINGS_MATCH 34`). [Client][client] accepts a limited set of fields.|
|`section`: `list_sections`, `create_section`, `update_section`, `reorder_sections`, `delete_section`, `add_task_to_section`, `remove_task_from_section`|PARTIAL|[Sections](../../src/sections.ts) of an active project: name, expansion state, full order (2–100), deletion of empty section by exact name. [Web and cloud `--workspace`](../../test/sections.mjs): order of two sections, reordering and moving of open primary tasks, return to project list. For [sections][section] Today there is no section.|
|`boards`: `list_boards`, `create_board`, `rename_board`, `delete_board`|PARTIAL|[Previous Web and cloud `--workspace`][progress]: list in display order, creation of To Do / Done columns, renaming, and deletion. [Renaming and deleting a board](../../src/boards.ts) require original titles and an empty manual card order. Deletion requires exact name and absence of attachment to the homepage. Filters and manual card order — in [SP][boards].|
|`list_boards` with `includePanels:true`, `reorder_boards`, `rename_board_panel`|IMPLEMENTED AND VERIFIED|[Contract](research/boards.md): board IDs and panel titles are returned. Reordering requires **all** 2–1000 unique board IDs. A panel title is updated via `Update Board` for a two-column MCP board. [Extended cycle](../../test/boards.mjs) has been verified in Compose and local Web `--workspace` up to seq 68.|
|`metric`: `get_metric`, `create_metric`, `update_metric`, `log_focus_session`, `delete_metric`|PARTIAL|[Web and cloud `--metrics`](../../test/metrics.mjs): free day (`metric: null`), creation with note, update of ratings, addition of 60 000 ms focus time, and deletion with confirmation of the entire entry. This does not affect task time. [Edit](../../src/metrics.ts) allows one reflection; for modifying session arrays — [SP Editor](research/metrics.md).|
|`issueProvider`: `list_issue_providers`|PARTIAL|[Public fields][integrations]: ID, type, and inclusion flag. Keys `plugin:…` are represented as `PLUGIN`. No configuration or provider management commands [providers][issues] and task unbinding are provided. SP is required for setup and communication with the tracker.|
|`pluginMetadata`, `pluginUserData`: `list_plugins`, `get_plugin_storage_stats`|PARTIAL|[Separate state slices][plugins]: list of IDs and enable flags; number of plugins and entries in the storage without keys and content. [Contract](../../test/integrations.test.ts) limits the output; data can be modified via the plugin itself and the SP manager.|
|`reminders`: `list_legacy_reminders`|PARTIAL|Entries are extracted from the [legacy snapshot array][reminders] containing only `id`, `type`, `relatedId`, and `remindAt`. For current tasks, `list_reminders` is used; there is no separate entry in the array. [Migration of the old copy][legacy] is performed by SP.|
|`task.attachments`: `list_link_attachments`, `add_link_attachment`, `update_link_attachment`, `remove_link_attachment`|PARTIAL|[Local and cloud Web `--extras`](../../test/attachments.mjs): adding, reading, modifying URLs and titles, removing by ID and exact URL. [Filter](../../src/attachments.ts) allows only `LINK` with limited HTTPS format without credentials, query strings, and fragments. Other [attachments][attachments] are not returned or copied; manage them via SP.|
|Active `WORK_CONTEXT`, context selection and timer of another SP|NOT APPLICABLE|`WORK_CONTEXT` is present in [the registry][registry], but context selection — [a non-persistent action][context] outside the 19 state slices. [SP snapshot][selection] clears `currentTaskId`; in production, `selectedTaskId` is also cleared. Managed on device; synchronized lists and time sums are discussed above.|
|Device-specific settings, notification delivery, local files|NOT APPLICABLE|Sync settings [part][local] are excluded during delivery or preserved locally. [Notifications][mobile] schedule the device, and the [attachment path][attachment-model] does not transmit the content of the local file. Configurable in the client and operating system.|
|Live calendar, tracker queries, plugin code execution|NOT APPLICABLE|These involve interactions with [providers and their caches][calendar] or client-side execution. The journal itself is not an API for external systems. Use SP or the corresponding service; configuration and synchronized results are separate entries above.|
|Local genesis `MIGRATION` / `RECOVERY`|NOT APPLICABLE|[SP Sender][genesis] excludes these operations for API providers. Local database migration is a SP task; network startup of MCP requires a full snapshot `ALL`.|

## Audit incoming persistent actions

[Catalog with source linkage][catalog] and its [generator][index] detect explicit
`isPersistent: true` in `src/app/**/*.actions.ts`. Re-running
`node scripts/catalog.mjs <checkout-SP>` on a pinned SHA and current modules: **132
declarations across 19 files**, all 132 match by the `actionType` string. The generator takes
into account local `enum` values, including [five Metric actions][metric-actions]. The
fraction below represents code matches / declarations per file, not the percentage of working
commands. Even for matches, `entityType`, `opType`, ID, fields `actionPayload`,
`entityChanges`, references, and state prior to the operation are critical. The status refers
to processing of incoming action families, not to a corresponding capability in the interface.
`[Task Shared]` actions are counted only within their own declaration.

|Family|Names|Status|Real path replay and gaps|
|---|---:|---|---|
|[Task Shared][shared]|30/30|PARTIAL|[Dispatcher][state]: creation, edit and deletion of tasks, conversions, moves, archive/restore, scheduling, deadlines, reminders, Today, project deletion, rules, and unconnected providers. `deleteTasks` requires matching ID and full tree composition. Mass editing limitations apply.|
|Task|10/10|PARTIAL|`Update Task Ui` only for `_hideSubTasksMode`, addition and move of child, [four child reorders](research/keyboard-order.md), [simple bulk edit](research/task-bulk.md), `Remove time spent` and [`RoundTimeSpentForDay`][round] with check of ID and leaf time.|
|TaskAttachment|3/3|PARTIAL|Addition, edit, and deletion of allowed HTTPS bookmarks (`TASK/UPD`). Not all types of SP attachments.|
|Project|19/19|PARTIAL|Creation, renaming, archiving/restoration, completion/opening, hiding, two `Auto Move`. [Replay backlog](../../src/backlog.ts): five reorders, two manual moves, and `Move all backlog tasks to regular`. [Settings and order](research/context-order.md).|
|Tag|6/6|PARTIAL|Creation, renaming, isolated [single and bulk deletion](research/tag-delete.md), [order and settings](research/context-order.md).|
|MenuTree|4/4|PARTIAL|Replacement of project and tag trees, `Update Folder`, `Delete Folder`. Creating a folder and moving an element are sent as tree replacement.|
|[WorkContextMeta][wc-meta]|5/5|PARTIAL|For `Move Task in Today` only `PROJECT`, `UNDONE` → `UNDONE` is allowed. [Four keyboard actions](../../src/keyboard-order.ts) accept `PROJECT` or `TAG`, including `TODAY`, with visibility order checking; nested level three `nestedUnderId` is not supported.|
|Planner|5/5|PARTIAL|`Plan Task for Day`, `Move In List`, [move, update day and position before task](../../src/planner-transfer.ts). `Transfer Task` — between different future days by `today` sender. `Upsert Planner Day` should not lose cards. For `Move Before Task` an existing anchor is required. The last two options — only replay.|
|Note|5/5|PARTIAL|Addition, edit, deletion, move, order. [Edit schema](../../src/ordering.ts) allows text and/or `isLock` with optional `modified` **or** a pinned flag, not all fields [Note][note-model].|
|[TaskRepeatCfg][repeat-actions]|6/6|PARTIAL|Binding and editing of the recurrence rule, including individual UPD templates for children of the last instance. [Bulk Edit](research/repeat-bulk.md) — `isPaused` or `projectId`. Both single and bulk DEL require no references, including both archives. `Delete Single Instance` adds an exception date. Unbinding on deletion — separate shared DEL.|
|SimpleCounter / Simple Counter|9/9|PARTIAL|[Handler](../../src/habits.ts): creation, edit, deletion, Today/For Date, stopwatch time addition, bulk deletion, order of selected entries. `Update all SimpleCounters` requires preservation of composition, types, and history. The last three actions — only replay.|
|[TimeTracking][time-actions]|3/3|PARTIAL|`Sync time spent` for `TASK`: one matching `entityChanges` delta or an empty array. For `TIME_TRACKING`, edit fields (`Update Work Context Data`) or replace a day (`Sync sessions`) by `PROJECT/TAG` + ID + date.|
|Archive|2/2|PARTIAL|Flush and compress — `ALL/BATCH` without ID. Both archives are required and session data must be in acceptable form; independent verification is available for flush.|
|Boards|6/6|PARTIAL|Creation, modification, deletion, sorting of boards and `Update Panel Cfg TaskIds`. For a separate `Update Panel Cfg`, the [SP handler is commented out](research/boards.md): MCP checks the form, ID, and links, then requires state immutability after reducer. This is not a method for renaming a panel.|
|Section|6/6|PARTIAL|Create, edit, delete and reorder sections. Add, move and remove tasks within an active project. Arbitrary tag contexts are unsupported.|
|Global Config|1/1|PARTIAL|`Update Global Config Section` — only allowed fields `tasks` and `misc`. Migration of part of the `misc` v1 deltas is performed separately in [the client][client].|
|IssueProvider/API|3/3|PARTIAL|Add provider in plugin format, edit common fields, sorting. Both deletions in Task Shared require empty `taskIdsToUnlink` and absence of links to active and archived tasks.|
|[Metric][metric]|5/5|PARTIAL|Addition, modification, `Upsert Metric`, deletion, and recording of focus session. Upsert — only incoming; during replay, modifications and focus recording may create a missing day.|
|Plugin|4/4|PARTIAL|Addition or replacement of a complete entry and deletion by key separately for data and metadata. These are incoming actions, not MCP write commands.|

Also connected: [delete cancellation](research/undo.md), [deadline scheduling and old Today
order](research/today.md), [project batch](research/project-batch.md), and [short
syntax](research/short-syntax.md). Only described forms are accepted. Only modules from the
[generator][index] connected to the [dispatcher][state] are counted.

[Bulk task edits and old tag actions](research/task-bulk.md) —
**PARTIAL**. Only `updateTasks` can affect archived entries; simple bulk edits are limited to
active tasks. `addTagToTask` and `removeTagsForAllTasks` modify `task.tagIds`, but not the
order in `tag.taskIds`. If, by the end of pull, relationships are not mutual, MCP returns
`REFERENCE`. For an entry, MCP [modifies `tagIds` via `updateTask`](../../src/tags.ts), while
[`batch_*`][flows] send individual actions. Verification of individual reducers does not
confirm these bulk transitions in independent Web.

**Beyond the 132 declarations:** [project copying][copy] sets `isPersistent` when dispatching
`[TaskRepeatCfg] Upsert TaskRepeatCfg`. [Replay][state] accepts only a new rule in an active
project, followed by a separate `repeatCfgId` + `created` edit on an unlinked root task. A
duplicate day in active tasks or either archive is rejected. [SP conflict resolution][lww]
synthesizes actions such as `[TASK] LWW Update` — **PARTIAL**: [six types](research/lww.md),
no recreation or tree moves. The [`ActionType` dictionary][types] also includes local and
system events. Incoming root snapshots are processed separately from deltas.

## What the runs establish

### Official Web client in the local lab

In the table, the [results of individual runs][progress] of the original [Web][web] are
presented. `seq` denotes the position in the journal of a specific run, not the number of
tests or tools. `MATCH_COLD_STDIO` means that after closing the browser, a new MCP process
read the journal up to this position.

|Profile|Final `seq`|What was verified in [scenarios][domains]|
|---|---:|---|
|Base|108|Including completion time without `doneOn` and splitting `misc` v1 into seq 34. `MATCH_COLD_STDIO`, `WEB_ROUNDTRIP_OK`.|
|`--extended`|117|Hierarchy, reminders, notes, time, queue, batches, timer, task order, days and menu|
|`--ordering`|28|Backlog filter, return, tags, sections, and order of recurrence template patterns|
|`--bulk`|43|Bulk operations, copy rule, delete tree and Undo|
|`--lww`|58|After ten LWW and compression, verification of rules with lastTaskCreation without string cursor: end of February 2032, second Monday, last Friday. Retry does not write.|
|`--workspace`|68|Boards, panels and order, sections, project workday, priority and deadline, archive tree.|
|`--archive-tracking`|8|Days of Inbox and Today, control of rights and sessions in IndexedDB.|
|`--calendar`|25|Weekly recurrence with section, time, reminder, deadline, and two subtasks; replay call and tree deletion|
|`--metrics`|5|Day entry, ratings, focus session, and deletion|
|`--extras`|13 / 37|First run: Markdown and return setup, HTTPS bookmark, reminder removal without deadline removal. Extended: also stopwatch, countdown, Planner move, note lock and move.|
|`--archive-tree`|18 / 22|Initial and enhanced verification of IndexedDB, in the second — child metadata, 180 000 ms, recovery, cleanup, and cold read.|
|`--folders`|15|Nested folders of both trees, tag transfer and return, menu verification after actions.|
|`--backlog`|17|Two orders of two tasks in backlog, renaming, visibility switching, and full return.|
|`--keyboard`|15|12 incoming permutations: four for each `child`, `PROJECT`, and `TAG`. Verification of order after each step, `MATCH_COLD_STDIO 15`, `WEB_ROUNDTRIP_OK`.|

Verification with NgRx covers affected fields and relationships, including entire `boards`,
`section`, `timeTracking` in `--workspace` and `metric` in `--metrics`. Full SP export was not
compared. [Basic runs](readiness-report.md) with seq 94 and 60, [separate archive
verification][progress] and [multiple Web clients](multi-web.md) — independent evidence. The
presence of new steps in the script does not confirm their execution in the previous run.

### Dedicated account on the official SuperSync service

- The [guarded `--queries` run][live] returned **48 positive results out of 52** at one
  journal position (previously 45 of 49). `get_note`, `get_archived_task` and `get_recurrence`
  had no matching objects (`NOT_FOUND`). Only `TODAY` was available for `get_tag_stats`
  (`INVALID_PARAMS`). All four previously returned [positive results](readiness-report.md) in
  separate cycles with newly created objects. A successful list query does not prove that the
  result was nonempty or that every field was compared with SP.
- [Journal][progress] confirms cloud cycles `--calendar`, `--workspace`, `--metrics`,
  `--archive-tree`, `--folders`, `--backlog` and `--flows`. Independent menu entries have been
  verified on seq 368 (`--workspace`) and 499 (`--backlog`).
- Independent [cloud Web](cloud-browser.md) confirmed creation of MCP task, renaming to SP,
  and reading in new MCP. Success of other live cycles does not by itself confirm their
  verification with the cloud Web. [Journal][progress] distinguishes interrupted
  `--collections` on seq 222–223 cleared to 226 and continuous replay 271–295 with independent
  menu recording at 285.

In [three protected cycles][progress] MCP → official SuperSync → SP Web, after each step [the
entries and order were verified](../../scripts/cloud-browser.mjs), and after a full re-read
[cleaning was checked][live]. Web only read. The comparison excludes local allocation and
numeric `modified` task values; cloud account settings did not change.

|Profile|`seq`|Confirmed result|
|---|---:|---|
|`--habits --web`|519–533|[Three counter types](../../test/habits.mjs), values and history, goal settings and cleanup of the test’s own entries.|
|`--planner --web`|534–552|[Moves between future dates](../../test/planner-transfer.mjs), Inbox and day order, unscheduling and deletion.|
|`--extras --web`|553–568|[Today note][domains], block and move to Inbox, HTTPS bookmark, remove reminder with deadline preservation.|

The last recorded interruption in the [journal][progress] during Compose — `OWNER` when
reading a habit via `InMemoryTransport` after series disablement. Successful runs of stdio and
cloud Web do not confirm recurrence of this contract. Remaining checks — in
[roadmap](roadmap.md).

[server]: ../../src/server.ts
[queries]: ../../src/queries.ts
[devices]: ../../src/diagnostics.ts
[commands]: ../../src/commands.ts
[flows]: ../../src/flows.ts
[state]: ../../src/state.ts
[client]: ../../src/client.ts
[archive]: ../../src/archive.ts
[repeat]: ../../src/recurrence.ts
[integrations]: ../../src/integrations.ts
[reducers]: ../../scripts/reducers.mjs
[index]: ../../scripts/catalog.mjs
[catalog]: research/operation-catalog.md
[progress]: implementation-progress.md
[permissions]: ../../test/permissions.test.ts
[qtest]: ../../test/queries.test.ts
[rtest]: ../../test/recurrence.test.ts
[atest]: ../../test/archive.test.ts
[cycles]: ../../test/note-cycle.mjs
[domains]: ../../test/domains.mjs
[lab]: ../../test/lab.test.ts
[races]: ../../test/races.ts
[producer]: ../../test/roundtrip.mjs
[web]: ../../scripts/browser.mjs
[live]: ../../scripts/live.mjs
[sp]: https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8
[schema]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/shared-schema/src/schema-version.ts#L36-L43
[misc]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/shared-schema/src/migrations/misc-to-tasks-settings-migration-v1-to-v2.ts#L45-L114
[models]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/model/model-config.ts#L49-L71
[snapshot]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/backup/state-snapshot.service.ts#L52-L79
[entities]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/shared-schema/src/entity-types.ts#L15-L37
[task-model]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task.model.ts#L105-L184
[rule-model]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/task-repeat-cfg.model.ts#L15-L114
[generator]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/task-repeat-cfg.service.ts#L577-L620
[streak]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/simple-counter/get-simple-counter-streak-duration.ts#L49-L114
[sessions]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/time-tracking/time-tracking.model.ts#L18-L58
[time-actions]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/time-tracking/store/time-tracking.actions.ts
[archive-actions]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/store/archive.actions.ts#L41-L60
[snapshot-route]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/sync.routes.snapshot-handler.ts#L239
[routes]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/sync.routes.ts#L349-L431
[config]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/config/global-config.model.ts#L402-L429
[section]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/section/section.model.ts
[boards]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/boards/store/boards.reducer.ts#L15-L32
[metric]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric/metric.model.ts#L10-L34
[issues]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/issue/issue.model.ts
[plugins]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/plugin-persistence.model.ts#L25-L53
[reminders]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/reminder/store/reminder.reducer.ts
[legacy]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/backup/migrate-legacy-backup.ts#L101-L102
[attachments]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task-attachment/task-attachment.actions.ts
[registry]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/core/entity-registry.ts#L292-L348
[context]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/work-context/store/work-context.actions.ts
[selection]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/backup/state-snapshot.service.ts#L209-L223
[local]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/config/local-only-sync-settings.util.ts#L3-L34
[mobile]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/mobile/store/mobile-notification.effects.ts#L206-L226
[attachment-model]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task-attachment/task-attachment.model.ts#L13-L23
[calendar]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/calendar-integration/calendar-integration.service.ts#L128-L163
[genesis]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/operation-log-upload.service.ts#L277-L290
[shared]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts
[delete-many]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L167-L198
[round]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.actions.ts#L177-L195
[wc-meta]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/work-context/store/work-context-meta.actions.ts#L14-L32
[note-model]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/note/note.model.ts
[repeat-actions]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.actions.ts#L46-L107
[metric-actions]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric/store/metric.actions.ts#L7-L18
[copy]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/project.service.ts#L551-L588
[lww]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/lww-update-op.util.ts#L16-L26
[types]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/core/action-types.enum.ts
