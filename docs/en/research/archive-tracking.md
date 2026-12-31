# Archiving when `timeTracking` is not empty · SP 20.4.0

[Русский](../../ru/research/archive-tracking.md) · [Documentation](../README.md)

Verified against `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`. Clarification to [archive
description](archive-repeat.md): the active state slice is no longer required to be empty.
`archive_task` moves all historically obsolete days **across all** projects and tags,
including external ones, into `archiveYoung`. A single ambiguous day is sufficient to reject
the entire operation before delivery or to halt incoming replay.

## What does SP do

- [`moveToArchive`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L204-L215)
  — `TASK/UPD`, root ID and the list of IDs in the tree. The
  [journal](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L297-L346)
  contains `{actionPayload: {tasks: [...]}, entityChanges: []}`. The payload includes neither
  the logical day nor sessions. Replacing all of `timeTracking` is a [local
  action](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/time-tracking/store/time-tracking.actions.ts#L51-L69).
- [Receiver](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/archive.service.ts#L346-L377)
  reads the active NgRx state slice and computes its `todayStr()` at the time of application.
  [Sorting](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/util/sort-data-to-flush.ts#L54-L88)
  keeps only an exact date match active, moves even future days, and preserves empty context
  maps in both slices. For a matching key `(project|tag, id, date)`, the **entire** active
  entry `s/e/b/bt` is assigned, without adding or filling missing fields.
- `timeSpentOnDay` of the task, `archiveOld` and label flush are not affected by this
  redistribution. Moving young → old requires a separate action.
  [Recovery](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L266-L281)
  returns only tasks. `get_work_sessions` shows `tier: "young"`; `update_work_session` does
  not edit archived days. `dryRun` verifies the transition, but `affectedIds` lists only
  tasks.

## Safe replay boundary

In [MCP](../../../src/archive.ts), date `D` is valid if `D + 1 day 00:00 UTC ≤ timestamp − 36 h`.
This is the receiver's day lower bound, not an attempt to guess "today":

1. The server [limits the future
   time](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-upload.service.ts#L106-L127)
   by default [to one
   minute](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/sync.types.ts#L579-L584).
2. [`DateService`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/core/date/date.service.ts#L65-L74)
   subtracts [up to
   23:59](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/start-of-next-day.util.ts#L60-L86),
   then takes the local date. The westernmost time zone is UTC−12. In total, this results in
   36 hours under standard server settings and synchronized receiver clocks. Delivery delay
   can only shift this boundary forward.

For example, at `timestamp = 2026-03-04T12:00Z`, days up to March 2 inclusive are processed.
March 3 might still be considered "today", and a future day could become "today" by the time
of delivery. Simulation time is used for preparation; `client.ts` sets the actual `timestamp`
of the operation. Replay rechecks it anew, without the process clock and without `doneOn`.
Context maps with no content do not require a timestamp. For dated entries without a valid
`timestamp`, ambiguous dates, empty active daily entries, or unknown structure, `UNSUPPORTED`
is returned. If there is already a differing entry for the same day in young — `CONFLICT`: SP
would have overwritten the data. An identical entry is safe.

The boundary relates to remote application. When a non-standard drift tolerance, lagged device
clock, or session edits within the same batch are present, delivery is not verified: [archive
effect
SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L251-L264)
sees the state after reducers of the entire package. Additionally, [local
SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/archive.service.ts#L228-L307)
may perform a flush before [dispatch
move](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task-archive-orchestrator.service.ts#L112-L130).
For a blocked outgoing operation, you can wait until all days become historical and then retry
the preview with a fresh `expectedSeq`. For already written deltas, waiting makes no
difference: verify the original client against the next full snapshot.

## Checks

Locally `node_modules/.bin/vitest run --no-cache test/archive.test.ts test/sessions.test.ts`:
18/18. `npm run check` passed. In a separate memory verification against the original
`sortTimeTrackingDataToArchiveYoung` at the specified SHA, the active and young state slices
for `todayStr` on March 3, 4, 5, 2026, and January 1, 2030 matched. For March 2, SP kept the
day active; just 1 ms before the checked boundary, MCP rejected the transition. At the
conflict `{s:5}` in young and `{e:7}` in active, SP retained only `{e:7}`, while MCP returned
`CONFLICT`.

**Web `--archive-tracking`**: On the own loopback account, days of Inbox and Today in active
and IndexedDB were verified, permissions, preview, archiving, restoration, and cold reading
(`ARCHIVE_DB_MATCH 6/7`, `MATCH_COLD_STDIO 8`). Separately [in
Compose](../security.md#deletion-race) both session race orders were accepted. For archiving D
and exclusive writer confirmation are always required.

Additional scenario with a separate project and tag:

1. On a one-time isolated loopback account, use [profile
   `--archive-tree`](../../../test/domains.mjs) as a base. Before archiving, record your weekly
   sessions via `update_work_session` into separate projects and tags, not linked to the tree.
   Wait for separate synchronization, verify `tier: "active"`, IDs, values, and original
   archives. Do not use an account with foreign sessions.
2. Execute `archive_task` with `dryRun:true`, then write and synchronize. Verify
   `root.timeTracking` [in NgRx](../../../scripts/browser.mjs) and `data.timeTracking` entries of
   the `current` state in both storage repositories `archive_young` and `archive_old` of the
   `SUP_OPS` database [in IndexedDB](../../../test/roundtrip.mjs). `TREE_DB_MATCH` itself checks
   only tasks. Empty context maps in active are expected, exactly one entry in young, previous
   old entries, and flush labels. Repeat after `restore_task` and cold pull.
3. Reverse path — archive in Web upon recent `lastTimeTrackingFlush` and verify the journal,
   MCP, and second SP profile. Independently create today's date in the third-party context:
   the MCP preview must return `UNSUPPORTED` without sequence advancement.
