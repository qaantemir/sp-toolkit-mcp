# Incoming `[Archive] Compress Archive` · SP 20.4.0, schema 4

[Русский](../../ru/research/archive-compress.md) · [Documentation](../README.md)

## Check SP Web → Local SuperSync → MCP

**One local run completed.** After `LWW_COLD_MATCH 45` the original Web sent a compression at
seq 46. The note disappeared, but the task and its time were preserved:
`ARCHIVE_COMPRESS_DB_MATCH 46`, `ARCHIVE_COMPRESS_QUERY_MATCH 46`,
`ARCHIVE_COMPRESS_COLD_MATCH 46`, `MATCH_COLD_STDIO 46`, `LWW_WEB_OK`.

On [the test harness with the original Web](../testing.md#comparison-with-the-official-client)
and with ready `dist`:

```sh
NODE_TLS_REJECT_UNAUTHORIZED=1 node scripts/browser.mjs "$sp" --lww
```

Only in `--lww` [archived task](../../../test/roundtrip.mjs#L378-L419) completed 366 days ago and
contains non-empty `notes`. A regular `Flush Young to Old` moves it to `archiveOld` together
with the note. The move itself does not prove compression.

After `LWW_COLD_MATCH` [separate step](../../../test/roundtrip.mjs#L513-L576) checks the task and
project assignment to the launch, absence of other archived tasks and sessions, presence of
both flush labels and validity of `seq`. [Verification with
Web](../../../scripts/cloud-browser.mjs#L362-L403) reads `current.data` from
`SUP_OPS.archive_young` and `SUP_OPS.archive_old`. Then the test invokes the original action
creator and passes the action to NgRx Web. The operation is formed, encrypted, and sent by SP
itself.

- In the journal, exactly one new operation `ALL/BATCH` without `entityId` and `entityIds` is
  expected. After decryption, both timestamps in `actionPayload` must match and the
  `entityChanges` must be empty. The ID is verified during replay.
- The only expected change in MCP state is the disappearance of `notes` from an archived task.
  The comparison with IndexedDB is done by JSON: in SP, the field may have a value of
  `undefined`. ID, project, `doneOn`, 60 000 ms, daily log entry, and labels
  `lastTimeTrackingFlush` must be preserved.
- Before and after compression, stdio checks `list_archived_tasks`, `get_archived_task`, and
  `get_worklog`. A cold `pull()` verifies `seq`, the set of operation IDs, clock time, and
  both archives. After `sync_pull` with `rebuild:true`, stdio reissues the requests. A new
  process, after browser closure, independently checks `seq`.

## Tree in a separate lab

`npm run test:e2e -- "$sp" --archive-compress-tree`: on seq 10 in the archive, the parent and
two children (60 000 and 120 000 ms) are present. After the Web operation on seq 11, only one
leaf task remains; the daily worklog before and after — 180 000 ms. IndexedDB, both cold
replay slices, and the new stdio have been verified. This is a standalone experience without
sessions; the move of the old leaf task is checked in `--lww`.

## Contract and boundaries

In revision `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8` [dialog][dialog] sets
`oneYearAgoTimestamp = timestamp − 365 × 86 400 000`. In [action][action] there is no list of
tasks. [Snapshot][capture] preserves the sender threshold. The local [effect][effect] and
remote [replay][replay] trigger one [handler][handler]. It applies the passed threshold
independently of the receiver's clock. Archives are stored outside NgRx: [service][service]
under lock `TASK_ARCHIVE` saves them in a single IndexedDB [transaction][store]. This lock is
local to the client.

For `(doneOn || 0) < oneYearAgoTimestamp` SP clears non-empty notes and part of root issue
fields. In a correct tree, individual child entries are deleted.
**regardless of age**. [Nested copies][flatten] `subTasks` may be preserved, but [recovery in
SP][restore] reads children by `subTaskIds`. Child time entries are not re-added. The former
parent becomes a leaf task, and [Worklog](worklog-totals.md) starts accounting for its full
daily sum. [MCP](../../../src/archive.ts#L276-L355) verifies both state slices, relationships,
and daily sum coverage of children. If a state slice is missing, replay stops; SP may
substitute an empty archive. To initiate compression, use the SP dialog.

`--archive-issue` creates in a new Web profile an historical leaf task up to the first
encrypted snapshot. On seq 2, the original Web cleared the note, provider reference, and five
auxiliary fields, preserving issueId, issueType, and timestamp. IndexedDB matches the cold and
incremental replay. Creation via standard `moveToArchive` was not extended: the missing active
provider results in REFERENCE, and an extended archive payload results in UNSUPPORTED.
Threshold equality, recurrence, and rejection on a corrupted tree — [module
scenarios](../../../test/archive.test.ts#L471-L562). Concurrent edits and snapshot acquisition by
a second Web are not verified here.

[dialog]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/dialog-archive-compression/dialog-archive-compression.component.ts#L96-L108
[action]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/store/archive.actions.ts#L41-L60
[capture]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L297-L346
[effect]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.effects.ts#L73-L102
[replay]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/sync-core/src/replay-coordinator.ts#L228-L257
[handler]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L409-L416
[service]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/archive-compression.service.ts#L79-L185
[store]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/persistence/archive-store.service.ts#L270-L294
[flatten]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.selectors.ts#L60-L77
[restore]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/restore-archived-task.service.ts#L67-L87
