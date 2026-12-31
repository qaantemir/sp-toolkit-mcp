# `BACKUP_IMPORT`: root change during unfinished write

[Русский](../../ru/research/backup-import.md) · [Documentation](../README.md)

**Compose: 2/2.** The new client and full re-read on the previous connection restored the
snapshot. Incremental reading from the old root stopped at `CLOCK` or `ORDER`. In both cases,
MCP preserved the queue and timer and did not resend the old entry.
[Test](../../../test/backup-import.test.ts) verifies the incoming operation, not the restoration
of a backup through the SP interface.

## SP Contract 20.4.0 · `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`

- [BackupService](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/backup/backup.service.ts#L435-L470)
  creates a new `clientId`, clock `{[clientId]: 1}` and a UUIDv7 operation ID. The local
  `entityId` equals the operation ID. The [snapshot
  request](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/sync-providers/src/super-sync/super-sync.ts#L389-L434)
  sends `opId`, not `entityId`. The entire [encrypted
  state](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/operation-log-upload.service.ts#L924-L961)
  goes into `state`, without an ordinary delta envelope. For `BACKUP_IMPORT`, [reason =
  `recovery`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/operation-log-upload.service.ts#L1109-L1122),
  `syncImportReason = BACKUP_RESTORE`.
- **Important difference of the lab:** [original
  loader](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/operation-log-upload.service.ts#L316-L325)
  requests `isCleanSlate: true`. [HTTP
  contract](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/shared-schema/src/supersync-http-contract.ts#L120-L143)
  allows the absence of this flag. The test omits it and adds a snapshot **of the same state**
  to its own one-time journal. The history is preserved. Journal clearing, data replacement,
  and Web behavior after such clearing have not been verified.
- `POST /api/sync/snapshot`
  [creates](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/sync.routes.snapshot-handler.ts#L232-L254)
  `ALL / [SP_ALL] Load(import) all data` with `opType` from `snapshotOpType`. Without this
  field, `SYNC_IMPORT` will result, even when `reason: recovery`. Unlike [causal
  `REPAIR`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/sync.service.ts#L419-L450),
  import changes the boundary of the acceptable write cursor. [SP discards operations that do
  not account for
  import](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/sync-import-filter.service.ts#L22-L41).
- `GET /api/sync/ops` [starts delivering from
  import](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-download.service.ts#L217-L267)
  even for non-zero `sinceSeq` before it. `op.vectorClock` contains only the new writer;
  [aggregate
  `snapshotVectorClock`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-upload.service.ts#L564-L575)
  in this experiment also included previous writers. It does not confirm acceptance of a
  specific old request.

## Observations on the real server

Both journals started with an encrypted `SYNC_IMPORT` schema 4 at sequence 1. In the first
case, task creation remained local. In the second case, the server accepted the creation at
sequence 2, the client verified the entry via GET, but before the local `confirm()`, it
preserved the queue. This is a halt before confirmation, without simulating a network failure.

|Queue state|Import seq|Reading from old cursor|After import|
|---|---:|---|---|
|Prepared, without POST|2|1 → 2: `CLOCK`|No tasks; delta of the second device at seq 3|
|Accepted, without local confirmation|3|1 → 3: `ORDER`; 2 → 3: `CLOCK`|Task present once; delta on seq 4|

For each `sinceSeq` from 0 to `seq import − 1`, the server returned only a new snapshot with
the original ID and the same ciphertext, without `gapDetected: true`. A separate [ID
verification in the test
database](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/test-routes.ts#L215-L272)
confirmed that previous operations physically remained. This is a skip during delivery, not a
check for physical history deletion during compaction.

In [replay MCP](../../../src/client.ts) a new snapshot with aggregated clock time is accepted on
cold start. During normal pull, sequence order validation rejects a seq jump, and the clock of
the adjacent operation does not cover the old clock. A full re-read via `pull()` without
cursor restored the database on the same connection. In [MCP](../../../src/server.ts) this
corresponds to `sync_pull` with `{"rebuild":true}`; the actual transport call in this test is
not included. State equality with the snapshot, clock composition, and new root `seen` have
been verified. After that, task renaming by another device is read and processed both
incrementally and from scratch.

After reconnection, `get_pending_operations` returned the original ID and `conflict`,
`get_active_timer` returned `detached: true`. `sync_push` for both entries and
`rebase_prepared_task` for the unsent one returned `OUTBOX` without POST. The SQLite
ciphertexts for both strings matched the originals and remained consistent after the next
delta. Even matching a task in the snapshot does not replace the receipt: the original ID is
inaccessible through the regular journal. Save the queue directory and verify the result
before further writing. A full replay by itself does not resolve the conflict.

## Replay

In [local Compose](../testing.md#real-server) with image `supersync-mcp-lab:6104ba7`, Node
26.13.0 and Vitest 4.1.12:

```sh
NODE_TLS_REJECT_UNAUTHORIZED=1 RUN_SP_LAB=1 node_modules/.bin/vitest run test/backup-import.test.ts
```

Fixed address `127.0.0.1:19876`, two new random accounts, separate E2EE passwords and
temporary directories. After verification of all IDs, only these two accounts were deleted by
their `userId`; the server confirmed both deletions. The cloud was not used.
