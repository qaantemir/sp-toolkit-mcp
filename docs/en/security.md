# Trust boundaries

[Русский](../ru/security.md) · [Documentation](README.md)

## Confirming a plan

`delete_task`, `batch_delete_tasks`, `archive_task`, `delete_project`, `delete_tag`,
`delete_menu_folder` and `delete_recurrence` require a plan. Call `sync_status`, then preview
the operation with `dryRun:true`, current `expectedSeq` and all execution arguments. If you
needed an exploratory preview to identify children or session dates, preview again with the
final arguments.

Exception: `delete_project` validates `sessionDates` even during `dryRun`. The preview echoes
the supplied dates rather than discovering them. First check the project’s work sessions using
`get_work_sessions` (`contextType: PROJECT`), accounting for date range, pagination and
storage tier. Supply the exact list of active session dates (up to 100), or omit the field if
none exist. Do not delete the project if you cannot verify the set.

Verify `operation`, `affectedIds`, `count`, dates and `expectedSeq`. Show the operator the
consequences. Only after explicit approval repeat the call without `dryRun`, adding
`confirmationId` within 120 seconds. The server stores one plan per process and account
connection. A new preview, restart, change of journal root, position or arguments requires
fresh approval. On `CONFIRMATION_REQUIRED`, stop and recheck state. Sending requires both
actual exclusion of other writers and flag X.

The identifier does not prove human involvement: the client can perform both steps itself. A
trusted client UI must ask for consent. Retrying an already queued operation follows a
separate reconciliation path using the original ID, with permission and freshness checks. The
queue does not store the preview token. A plan is not a server-side CAS.

See the [ADR and single-writer requirements](architecture.md) for all seven cascades. On
`CASCADE_CONFLICT`, stop writes and reconcile all clients. The server has already accepted the
racing operation. Public LINK results exclude `join` and `redeem`, but an arbitrary URL may
itself grant access. Never put secrets in bookmarks.

The client trusts its process, OS, secret manager, local operator and chosen origin. The
server operator sees the JWT and request metadata but not the E2EE password. A full JWT
permits actions on the client’s behalf, including submitting operations and deleting data.
Capture access is limited to entering tasks and cannot replace a JWT for reads. No separate
server-side read-only role has been established here.

At [runtime](../../src/client.ts) the client uses GET and, in read-write mode, POST
`/api/sync/ops`, without redirects, excludeClient, WebSocket or telemetry. `list_devices` uses
GET `/api/sync/devices`. Write mode stores the encrypted timer and queue on disk. Do not share
the SQLite file or backups. TLS verification is mandatory. Plain HTTP is allowed only on an
explicit `127.0.0.1` lab address. Do not use proxies or untrusted base URLs. Userinfo, query
and fragment are forbidden. Pass the token without `Bearer `, spaces or control characters.
Local format checks do not authenticate the JWT; the server decides. Empty and whitespace-only
passwords are rejected. Other passwords are passed to E2EE without trimming. The server may
still log access. Do not save environment dumps, process dumps or Docker inspect output.
Secrets and keys remain in memory until the process exits. The client cannot guarantee memory
erasure, swap protection or cleanup of external logs.

## Replay limits

The CLI prints only counters or permitted error codes in diagnostics. When embedding it, never
print exceptions, HTTP bodies or client data. A malicious server can withhold operations,
change unsigned metadata or exhaust memory with a large response. A 30 s request timeout, 200
pages, 64 MiB per page and 256 MiB per replay do not cap memory used by expanded state. The
180 s budget is checked between pages and operations; it cannot interrupt a running reducer.
Up to 64 MCP calls are accepted at once, including the active call. `BUSY` means the request
was not queued. The client does not perform full SP validation or independently detect all
rollbacks.

The MCP client is a separate trust boundary. Anyone with stdio access can page through the
entire available projection. Treat task and note text as untrusted, including for AI. Results
are limited to permitted fields, 100 rows and 64 KiB of JSON before duplication in
text/structuredContent. The application does not open links or run commands from data. Do not
grant the agent access to the environment or private live configuration via other tools.
[Bookmarks](../../src/attachments.ts) and [integration titles](../../src/integrations.ts) filter
recognizable secret formats, including GitLab token prefixes. Invitation and recovery paths
and links with UUIDs are excluded from results. An existing bookmark containing a UUID can be
replayed but cannot be returned or edited. The heuristic cannot tell whether an arbitrary URL
is public.

Writes require `read-write` and a device ID. Archiving tasks, decreasing a counter, setting an
absolute value, deleting, correcting time, skipping an occurrence and canceling a timer also
require `SP_ALLOW_DESTRUCTIVE_OPERATIONS=true`. Authorization depends on the command, not just
`DEL`: `update_worklog` remains a protected `UPD` even when increasing time. After a restart
the new process permissions apply to `sync_push`, `sync_now` and retries of the original
command. Without permission even an observed protected operation cannot be removed from the
queue. A `read-only` connection never opens the local queue. A cursor cannot move between
connect instances. Normal operation has no server-side marker check: use only lab credentials
for testing.

## Local queue

On Linux `SP_STATE_DIR` must be an absolute path without `..` or symbolic links. The effective
process UID must own the directory, with mode exactly `0700`. Ancestors must belong to this
UID or root. Group or other write access requires the sticky bit (e.g. `/tmp`).
`pending.sqlite` and any `-journal`, `-wal` or `-shm` files must be regular files with the
same owner, mode `0600` and one hard link. The client checks this on every open. On `CONFIG`
or `OUTBOX`, check the path, owner and permissions. The client never fixes them automatically.
These checks do not protect against a process with the same UID, root or restoration of an old
database. Use one writer per ID.

The API URL and device ID select the slot. The encrypted content binds it to the token.
Changing the token or password prevents recovery of the previous intent. Drain the queue
before changing credentials or the fingerprint format. Never bypass `OUTBOX` by switching
directories or deleting the database: the operation might have been accepted. Before
resending, the client checks the stored request, current slot, clocks and simulated result.
`DUPLICATE_OPERATION` alone cannot clear the entry without evidence in the journal.
`APPLIED_OUTBOX` means the receipt was verified but local cleanup failed, possibly because
another process replaced the row. Check the ID via `get_pending_operations`, preserve the new
entry and do not repeat the business action.

## Deletion race

Without `SP_EXCLUSIVE_WRITER=true`, MCP rejects both initial submission and retry of
`delete_task`, `batch_delete_tasks`, `archive_task`, `delete_project`, `delete_tag`,
`delete_menu_folder` and `delete_recurrence` with `EXCLUSIVE_REQUIRED`. Destructive access
allows a preview and is also required to verify an already accepted request without another
POST. The flag does not disable SP on other devices. Finish syncing them, stop the other
writers, refresh `seq`, run `dryRun:true` and check the scope. If that is impossible, defer
the cascade. See the [SP alternatives](research/cascade-race.md).

In `archiveAfterPreflight`, the server accepted archival and a write to a historical session
in a different context in both orders. When the session came first it moved to young despite
being absent from the preview. MCP reported `CASCADE_CONFLICT`. In the opposite order the
session stayed active, the sender received `UNCONFIRMED`, and the next read after restart
stopped with `CLOCK`. Both cases retained the second writer’s queue head. `sessionDays` is
checked locally and is not part of the protocol.

In [Compose](../../test/races.ts) `membershipAfterPreflight` delays only the delivery of the
deletion request until after the last GET. The second device adds a child with a new ID. The
server accepts **both** encrypted operations in CRT, DEL order, both for the leaf and for the
tree. This is not a race for an already-known ID: the server [compares declared
targets](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L217-L291).
`lastKnownServerSeq` [prunes the old root but does not prune a regular concurrent
delta](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/sync.service.ts#L274-L307).
Strict verification `repairBaseServerSeq` applies only to state replacement during `REPAIR`.

[The bulk
reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-crud.reducer.ts#L484-L560)
appends the IDs of current children to the passed IDs. In the experiment, a new child
disappeared from the result of this reducer. [Single
deletion](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.util.ts#L347-L377)
also searches by `parentId`. Here, the test harness throws `REDUCER` on `devError`, while
[production
SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/dev-error.ts#L12-L24)
records diagnostics and continues. `parentIdsKeepingSubTasks` governs time transfer, without
restricting the set of deleted tasks.

If the last GET already shows a change, MCP stops **before POST** with `CONFLICT`. When the
journal already contains a task deletion concurrent with data changes, `CASCADE_CONFLICT`
indicates that the cascade might have exceeded its approved scope. MCP withholds this
projection and retains the pending entry across restarts. `error.serverSeq` is the cascade
position, not the confirmed cursor. `error.operationId` appears only if writer, ID, metadata,
clock and ciphertext match the local queue. If replay is blocked, `get_pending_operations` and
`get_sync_conflicts` provide the same diagnostic. This detects a risk; it does not roll back
an accepted operation. Stop writes, preserve the encrypted queue and independent pre-sync
backups, then reconcile the history and tree with the other writer. Do not retry deletion or
reset the journal. With concurrent clients, complete the task instead and delay deletion until
all clients have synchronized and other writers have stopped. An ordinary POST does not
guarantee atomic deletion based on `expectedSeq`.

## Replacing the journal root with a pending write

A [causal
REPAIR](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-download.service.ts#L223-L267)
requires `repairBaseServerSeq = serverSeq − 1`. If such a snapshot arrives during an
incremental read, the client rereads the journal from scratch to check the snapshot and
aggregate clocks. It never automatically sends an old request against the new root.

- If submission may have occurred, call `sync_push` with the original `operationId`. For a
  base at `N`, the client checks the snapshot result and clock coverage. An additional GET
  with `sinceSeq=N&limit=2` must return precisely the original operation at `N+1` (ID, writer,
  metadata, clock and ciphertext) and the same `REPAIR` at `N+2`. Only then is the queue
  cleared and, for `stop_timer`, the session closed with it. On `APPLIED_REFRESH`, reread
  state; **do not repeat the action**.
- For a `prepare_task` that was definitely never sent, explicitly call `rebase_prepared_task`
  with the current `expectedSeq`. After a root change this requires `REPAIR` at `N+1`,
  compatible clocks, no detached timer and a matching post-simulation fingerprint. Operation
  ID, task ID and ciphertext are preserved. Submit separately via `sync_push`.
- A missing prefix, a different base, a failed check, `SYNC_IMPORT` or `BACKUP_IMPORT`
  prevents automatic confirmation. Preserve the queue and reconcile the journal against an
  independent SP client. Matching end values or a matching counter alone are insufficient. The
  fingerprint covers the verified business slices, not the entire SP export.

## Legacy deltas

In addition to actions that migration leaves unchanged, one narrow transformation [v1
`GLOBAL_CONFIG/misc` → `tasks` or `misc` +
`tasks`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/shared-schema/src/migrations/misc-to-tasks-settings-migration-v1-to-v2.ts#L45-L114)
is supported. Only the `[Global Config] Update Global Config Section` (`UPD`) action with
`sectionKey: "misc"` and `sectionCfg` directly or in `actionPayload` with an empty
`entityChanges` is allowed. The original `globalConfig.misc` must be present, and at least one
of the seven transferable fields is required. In addition, the following fields are permitted:
`isMinimizeToTray`, `isConfirmBeforeExit`, `isConfirmBeforeExitWithoutFinishDay`,
`isDisableAnimations`, `startOfNextDay`, `startOfNextDayTime`. Both parts are applied in
memory as a single entry with original IDs, seq numbers, and timestamps. Unknown fields, raw
sets of settings without a section key, other transformations, and `deleteProject` prior to v4
block reading. These settings do not provide access to connection parameters or MCP
permissions.

Tests: [HTTP and migrations](../../test/client.test.ts), [SQLite](../../test/outbox.test.ts),
[permissions after restart and scenario 43](../../test/recovery.test.ts). The last uses a
synthetic HTTP journal on loopback with real encryption. It does not by itself verify the
official SP client or the cloud service.

The lab producer and Playwright are excluded from the npm package. Use only synthetic data,
random usernames and a dedicated loopback port without connecting to a user database. Never
expose TEST_MODE publicly. Ordinary CI tests require no secrets.
