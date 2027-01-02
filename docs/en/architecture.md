# Architecture and decision records · 1.2.0

[Русский](../ru/architecture.md) · [Documentation](README.md)

## ADR 0001 · Recovery coordinator (Accepted for 1.1 RC)

Keep acceptance in `client.ts`. A committed checkpoint is a previously validated
cursor plus conflict boundaries, never authority. A bootstrap checkpoint represents
unfinished work only. Neither sequence nor an empty delta proves continuity.

|Stage|Gate to advance|
|---|---|
|Protocol and cost|Identify prefix evidence; measure equivalent KDFs before switching|
|Replay|Bound key churn; retain crypto vectors, deadlines and public errors|
|Store and delta|Authenticate, verify history, compare full state and subsequent transitions; bypass pending writes|
|Bootstrap|Require proven page boundaries, cumulative budgets and interruption equivalence|
|RC|Security, load, package, lab, Web and host evidence; cloud targets measured separately|

## ADR 0002 · Local cache keys (Accepted for 1.1 RC)

Experimental implementation: [checkpoint.ts](../../src/checkpoint.ts) stores one
V8 serialization of state, seq, receipt time, local completion, clock, ordered
`seen`, barrier/menu/data clocks, field frontiers, local time markers, repair proof
and root/tip SHA-256 digests. Maps, sets and undefined survive. Bump the header for
incompatible engine, schema or serialization changes. No key cache, environment,
intent, timer or pending receipt is serialized.

In 1.2 the cursor retains the previous project status change or ordinary task
insertion and its preceding clock. This allows checking an adjacent concurrent
pair across restarts. A 1.1 cache lacks that evidence and requires full replay.

Format: `SPCK:1:engine2:schema4:`, random salt (16 bytes), random IV (12),
AES-256-GCM ciphertext, tag (16). Header through IV is AAD. Fixed scrypt
(N=32768, r=8, p=3, 32 bytes) takes the JSON pair [password, token] and a salt
prefixed by the format and SHA-256 hex of JSON [ops URL, token, client ID or empty].
That digest names the file. Token rotation misses; password change fails authentication.
Reject files above 16 MiB before allocation and authenticate before deserialization.
File disclosure reveals size, changes and binding correlation. This assumes trusted
credentials, OS, directory ancestors and pinned server; no protection against a
compromised process, malicious origin or database rollback preserving both anchors.

On first pull without pending intent or explicit rebuild, compare the cold root
including `snapshotVectorClock`, then read from seq−1 and compare the entire retained
row including ciphertext. Replay the remaining rows from that response. On mismatch
start at zero within the shared budget. Errors never serve stale data. A valid old
file can add work but cannot bypass these reads. With pending intent, replay from
zero to reconstruct original receipt evidence. The outbox alone controls retry.

Use an existing dedicated absolute local POSIX directory (0700) in `SP_CHECKPOINT_DIR`.
Unset disables it. Save on changed cursor at most once per 30 s per connection.
Writers use exclusive mkdir and compare file hashes under lock before writing
0600 ciphertext, fsync, same-directory rename and directory fsync. No wait or lock
stealing. I/O failure skips caching. After a crash stop all users before removing
orphan `.lock` directories and `.tmp` files or clearing the dedicated cache directory.
Never delete `pending.sqlite`. `SP_SYNC_DIAGNOSTICS=true` emits aggregate stderr
JSON (ready, elapsedMs, checkpoint, successful seq or PAGE_LIMIT reason); frozen
stdio schemas stay unchanged.

### Restricted bootstrap recovery

Only a cold read-only pull with an empty slot can write `kind: bootstrap`.
No accepted checkpoint is displaced. After five seconds, at most once per five
seconds, consider a nonfinal page only after sequence, progress, snapshot and
relationship checks. Skip invalid cuts. Leave at least two probe pages and
one second of estimated headroom; a running KDF or save is not preemptible.
The 500-row page may still outlive an external timeout. Reducing it would
also reduce the maximum accessible history under the 200-page ceiling.

After interruption start a new stdio process and call `sync_status`. A matching
root, tip and nondecreasing known head permit continuation after the verified row.
The first suffix row must be its successor. Preserve every frontier and `seen`
as above. No pending or speculative write data exists on this path. Resume
uses the cold replay branches (including REPAIR), never registers the private
cursor, and still requires the final schema and relationship checks. A new
snapshot changes the root and forces replay from zero. A writable process ignores
progress. No background work, partial responses or new MCP error codes.

Store remaining bytes/pages, an absolute 180 s expiry (including downtime)
and at most three resumptions. Charge probes and record the attempt under
the file version check before continuing. Budgets cover the saved prefix and
continuation; work lost since the last save cannot be counted exactly. Expired
or ineligible progress starts an ordinary full pull. Explicit rebuild ignores
the cache. A trusted clock is required. This cannot extend the internal deadline
or guarantee progress after repeated kills. Stderr reports `bootstrapSeq` only
after persistence, separately from the accepted cursor.

```mermaid
flowchart LR
  SP[Official SP] --> SS[SuperSync]
  Agent[MCP client] -->|stdio| CLI[Node: main.ts]
  subgraph Process[One process per account]
    CLI --> MCP[server.ts: SDK, queue]
    MCP --> Q[queries.ts: schemas and queries]
    MCP --> C[client.ts: pull and cursor]
    C --> V[shared-schema and sync-core]
    C --> S[state.ts: validation and replay]
    S --> R[vendor/reducers.js: NgRx]
    S --> RAM[(RAM)]
    Q --> RAM
  end
  MCP --> F[flows.ts: batches and queue]
  F --> W[commands.ts: validation and simulation]
  W --> C
  C --> O[(outbox.ts: encrypted SQLite)]
  C -->|GET and POST ops| SS
  SS --> DB[(Server database)]
```

### ADR: persist the original request before sending it

A single slot per endpoint and device prevents reuse of a vector clock value. Before network
access, SQLite stores the encrypted intent, the root operation ID and the POST body. The
binding checks the token. Changing it blocks a pending request. The process user must own
`pending.sqlite`, with mode `0600`. Confirmation deletes only the matching entry. After an
uncertain outcome, retries use the same IDs and ciphertext. During replay the client checks
metadata and ciphertext, then the state fingerprint immediately after the operation. For an
independent task or note edit concurrent with a menu-only write, the comparison uses the
original menu while the cursor retains the new one. A mismatch keeps the entry in the queue.
`APPLIED_REFRESH` means the result is confirmed but the journal advanced by more than one
operation. Only the current batch item persists; after a crash the remainder does not start
automatically. `APPLIED_OUTBOX` preserves the receipt if local compare-and-delete fails. It
neither requeues the confirmed operation nor deletes another row. The `v2:` fingerprint covers
additional slices including metrics, sessions and settings. The previous format remains
verifiable for older queues.

```mermaid
sequenceDiagram
  participant A as MCP
  participant H as Host
  participant S as SuperSync
  participant R as Replay
  A->>H: tools/call
  H->>H: validate name and arguments, serialize
  alt startup / rebuild
    H->>S: GET ops sinceSeq=0
    S-->>H: page with SYNC_IMPORT
    H->>R: decrypt, check baseline
  else subsequent call
    H->>S: GET ops sinceSeq=lastAccepted
    S-->>H: new entries only
  end
  loop until hasMore=false
    H->>R: seq, ID, schema, clock, decrypt, action, reduce
    opt another page available
      H->>S: sinceSeq=last applied seq
      S-->>H: page
    end
  end
  alt journal is continuous and relationships are valid
    R-->>H: state and cursor
    H-->>A: seq, checkedAt, permitted fields
  else conflict, interruption or unsupported case
    H-->>A: error without stale data
  end
```

## ADR: confirming a single command

`server.ts` serializes calls. `commands.ts` checks permissions and expectedSeq, applies the
allowed action to a copy of the state and checks relationships. `client.ts` increments the
device clock component, encrypts the payload and submits POST ops. Confirmation requires
another GET with the original ID and a state comparison. If a response is lost, the client
reconciles without another POST. expectedSeq is not a server-side CAS: check `operationId` and
state after a race. Before the first POST a `prepare_task` draft can be explicitly rebased
(`rebase_prepared_task`). Atomic replacement of the row before sending prevents rebasing a
request already sent.

## ADR: exclusive writer for cascades

`lastKnownServerSeq` does not prohibit receiving a regular operation after changes to the tree
structure. In [the experiment](research/cascade-race.md), the reducer may affect other IDs,
even if the original list is fully declared. [Archive](research/archive-tracking.md)
additionally reads sessions from all contexts. Therefore, `client.ts` requires
`SP_EXCLUSIVE_WRITER=true` in addition to `SP_ALLOW_DESTRUCTIVE_OPERATIONS=true` for
`delete_task`, `batch_delete_tasks`, `delete_project`, `delete_tag`, `delete_recurrence`,
`delete_menu_folder`, and `archive_task`. The `prepare` and `transmit` steps verify the delta
(`DEL` for `TASK`/`PROJECT`/`TAG`, `[Task Shared] deleteTaskRepeatCfg`,
`[MenuTree] Delete Folder`, or `[Task Shared] moveToArchive`), including during retry via
`sync_push` or `sync_now`. Confirmation is given by the operator after stopping other writers;
there is no lease in the protocol. Without exclusive access, D allows only previews and
verification of proven deliveries. If the last GET detects a journal shift, the client returns
`CONFLICT` without POST. The corresponding record can be deleted only if it matches and has
`unclaimed=true`: after the flag change, the absence of a response no longer proves the
absence of delivery. Replacing a SQLite row does not block other writers on the server. Once
the server accepts a concurrent cascade, the client can only withhold an unverified result and
offer [diagnostics](security.md#deletion-race) are possible.

## ADR: full snapshot before projection

PoC lost lists and relationships. Now Zod preserves additional snapshot fields; a copy is
created on the first delta. Task/project slices are translated into tasks/projects in NgRx. In
the order of registry, nine meta-reducers are applied: section, CRUD, scheduling, deadline,
project, planner, task batch, short syntax, and LWW; followed by feature reducers. Example of
creation **in SP**: addTask → CRT → task adapter → taskIds/backlogTaskIds and tags →
verification of relationships. `updateTask` uses a whitelist of fields; `moveToOtherProject`
requires matching the current project and list of children, and moves the parent with
children. Upon note deletion, the source is verified and collections and noteIds are updated.
Deletion and archiving are limited to verified trees with one level of children. Unsupported
cascades and unknown bulk actions halt replay.

[Generator](../../scripts/reducers.mjs) takes the code of a specific SHA. The Angular compiler
provides JIT dependencies for NgRx in Node; browser APIs are not available in the runtime
path. Platform flags are disabled, the console is removed from the fragment, and `devError`
throws an exception. This is not the full SP environment: there is no Angular DI application,
Effects, instance scheduler for recurrences, or external integrations.

## ADR: incoming LWW operations

[The winning update in
SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/lww-update-op.util.ts#L41-L132)
arrives via a separate `UPD`. Before `convertOpToAction`, the IDs within the encrypted
payload, metadata, mode, and allowed fields are [verified](../../src/lww.ts). Existing TASK,
PROJECT, TAG, NOTE, SIMPLE_COUNTER, and TASK_REPEAT_CFG are supported. The `patch` operation
allows explicit clearing of selected task fields; `replace` must preserve all other fields of
the target. The order of pinned notes, `noteIds` of projects, and `taskIds` of tags is
independently computed; the entire result is matched with NgRx, including untouched entities.
The numeric `modified` field is set by the receiver itself. Recreating a deleted entity and
moving the tree via `projectMoveFootprint` are not allowed. Clock verification occurs prior to
replay.

## ADR: reading, conflicts and recovery

The cursor is bound to the connection instance. Lack of progress, duplicate IDs, incomplete
pages, writer clock regressions, and unsupported concurrent branches block commit. Delivery
order is not used in place of conflict resolution. On network errors, the next call re-reads
from the last accepted position. By default restart starts from zero. See ADR 0001–0002
for optional recovery. There are no background retries. When the
prefix is skipped, a full encrypted snapshot of schema 1–4 (`SYNC_IMPORT`, `BACKUP_IMPORT`,
`REPAIR`) with `snapshotVectorClock` covering the writer counter and without `gapDetected` is
required. For [BACKUP_IMPORT](research/backup-import.md), a full re-read is necessary; the
queue cannot be transferred through such a root. On the test harness, `REPAIR` v4 has been
verified to preserve the state after snapshot v1 and delta v3. A new root prevents automatic
retransmission of intent from the old journal. For causal REPAIR with proven same business
state, writer clocks and boundaries are checked. For already delivered entries, in addition to
this, the original operation and its receipt in the journal are required. In case of loss of
evidence, the queue is preserved. Page size is limited to 64 MiB after decompression, depth —
200 pages.

## ADR: in-memory migration only

After decrypting a schema 1–3 snapshot and before validation,
[migrateState](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/shared-schema/src/migrate.ts)
from the generated module is used. The source, ID, clock, and ciphertext remain original.
Delta is allowed only if the result of `migrateOperation` matches the original operation
except for version and if a handler is present. The only permitted transformation is verified
splitting of `GLOBAL_CONFIG/misc` v1 into `tasks` or `misc` + `tasks` using
`globalConfigReducer`. Other splits, deletions, content transformations, and unknown versions
halt reading. For the old `deleteProject`, the v4 semantics based on a single marker cannot be
applied. `get_schema_version` shows the target version, not the version of the first snapshot.

## ADR: model limits

Time: [statistics](research/worklog-totals.md) aggregates `timeSpentOnDay` from leaf tasks in
active and both archives, without double-counting the parent. This is not session history,
breaks, or Focus Mode data. Negative `syncTimeSpent` is forbidden by the upstream validator:
for subtraction, `[Task] Remove time spent` with positive duration is used.
`generate_occurrence` creates the next calendar instance upon explicit call; first the root,
placement, and children, then the cursor. After an interruption, deterministic IDs and already
applied prefix are verified. Incoming `addTask` of a daily series is checked separately from
the subsequent `updateTaskRepeatCfg`: the original [SP
service](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/task-repeat-cfg.service.ts#L576-L613)
sends two distinct actions. Retrieving a task does not justify moving the recurrence rule
cursor independently. For an untimed instance, IDs, day, project, exceptions, active tasks,
and both archives are verified. `getNewestPossibleDueDate` from the same SHA determines the
allowable day. Moving an already created task does not alter the original day.

Incoming `Flush Young to Old` replays the [SP
handler](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L359-L393):
uses the time from the action, not the receiver's clock. Both groups and labels are updated
together after checking relationships and sessions. An unknown session format blocks replay. A
missing state slice cannot be issued as empty. The local timer is stored encrypted separately
from the intent. A successful verification of `stop_timer` removes both records in a single
SQL command. In case of server rejection, the timer remains. The session counts towards the
start date, up to 24 hours. Write simulation and batch preview check that a task with an
active timer remains available for time logging. When saving a request, SQLite verifies that
the timer row has not changed, including the case where no row existed. This is a local
safeguard: another writer does not see the session and may independently modify the task.
