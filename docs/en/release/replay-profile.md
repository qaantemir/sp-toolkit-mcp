# Replay profile for 1.1.0

[Русский](../../ru/release/replay-profile.md) · [Documentation](../README.md)

## 1.1 development measurements (separate from the 1.0.1 baseline below)

Node 26.13 Linux, synthetic loopback, independent processes. Two series of ten
sequential derivations: hash-wasm 2019–2051 ms, peak 705 MiB; Node native sync
1438–1467 ms, 118 MiB. The runtime uses the **async** Node API sequentially,
same 65536 KiB, three passes, one lane, 32 bytes. [UTF-8 equivalence test](../../../test/checkpoint.test.ts).
No addon, new dependency or license. Native availability follows Node builds;
older Node 24 without the API keeps hash-wasm and its memory risk. The WASM
source allocates a fresh interface and grows linear memory per derivation;
module caching does not guarantee prompt reclamation. RSS alone cannot prove a leak.

The pinned `session-cache.ts` derives a random salt on an encrypt-key miss.
SP can restore that key via SessionKeyStore. Device/session churn or clearing
keys can introduce salts; no growth rate follows. MCP retains only RAM keys.
FIFO 256 covers the measured cycle, not arbitrary working sets. A cycle of
257 can still thrash. No parallel KDF or deadline increase.

Rebuild with `node scripts/build-replay-profile.mjs`. Repeat
`node dist/replay-profile.mjs lab 3262 100 101` and replace 101 with 211.
Four fresh reads each (two lab runs, including restarts without persistence):

|Cyclic salts|Misses / hits|Wall s|Peak MiB|Warm ms|
|---|---|---|---|---|
|101|101 / 3161|15.62–17.59|205–208|1.29–1.31|
|211|211 / 3051|33.26–39.29|207–212|1.38–1.39|

`node dist/replay-profile.mjs checkpoint 3262 100 211` measured 40.73 s
including save, 136135 bytes. Three fresh restores: 215–229 ms, 160–169 MiB,
two GETs, zero historical derivations and zero applied rows. For `10000 1000 10`:
501090 bytes, 232–252 ms. For `3262 100 1` on a local disk: serialization
0.29 ms, seal including scrypt 186.84 ms, write with sync 11.87 ms, read
0.17–0.18 ms, load including scrypt 173–176 ms. Timings exclude Node startup;
other workloads ran during some trials. These are not measurements of the
original account, original cloud limits, host lifetime or durable storage.

Protocol review at the matrix pin: `operation-upload.service.ts` allocates
under lock (duplicate insert unwinds its unused number); `sync.service.ts`
preserves lastSeq across clean slate and deleteAllUserData. Password change
clears keys and uploads a clean-slate SYNC_IMPORT. No public generation ID.
Under the pinned append/prune model the retained root and tip bind the prefix;
this is not a cryptographic proof against arbitrary database edits. See
[ADRs and limitations](../architecture.md). A new full root invalidates the
cache. Receiver-local `modified` timestamps vary between independent replays;
freeze Date for strict cursor comparison. A credential or file failure never
authorizes a POST. [Recovery tests](../../../test/recovery.test.ts) exercise lost
responses, pending receipts, replacement, corruption and REPAIR.

### Recovery matrix (synthetic)

Rebuild as above. Arguments after `node dist/replay-profile.mjs`:

|Scenario|Observed result|
|---|---|
|`checkpoint 3262 100 211` after adding progress saves|32.97 s cold, 216.47 MiB, 136152 bytes; three restores 204–208 ms, 2 rows, 0 misses|
|`checkpoint 50000 100 1`|100 data pages; 331 MiB cold, 246–259 ms restore|
|`checkpoint 100 10000 10`|Large snapshot: 272 MiB cold, 341–344 ms restore|
|`checkpoint 1000 100 100`|209–222 ms restore|
|`checkpoint 1000 100 1000`|One cold run: 165.38 s, 1000 misses, 220.49 MiB peak; three restores 210–217 ms. Little deadline margin|
|`checkpoint 3262 100 1`|Including spawn through exit (`restoreProcessMs`): 674, 740, 789 ms; profiler process, not MCP negotiation|
|`lab 1000 100 10 1 500 grouped` and `random`|10 misses each, four reads 1.71–1.82 s|
|`delta 1000 100 1`|Append 1, 100, 1000 across restarts; each cursor deep-equal to full replay, then 0 applied|
|`interrupt 3262 100 50`|SIGKILL after 500, new process applied 2762 in 8.94 s (50 derivations), next restore 209 ms|
|`interrupt 1000 100 50 1 100`|Server capped pages at 100; after killing at 100, 11 GETs and 900 applications, 50 derivations again|
|`lab 201 100 1 1 1`|Two runs stopped after 200 pages, no accepted state|

The first four size tests cover independent pressure from journal length and
entity count. A combined 50000 × 10000 trial had no usable result (temporary
storage quota). The interrupt test assumes page one takes at least five seconds.
It models process death, not host eviction. A separate local two/four-process
race used a common empty generation and 136135-byte synthetic payload: one
successful save per run (192–208 ms from simultaneous release through exit,
two runs per size). [Storage tests](../../../test/checkpoint.test.ts) inject
serialization failure, ENOSPC and SIGKILL before rename, cross-account file
substitution and stale generation. Allocation failure is simulated, not a real OOM.
The [stdio crash test](../../../test/recovery.test.ts) kills the writer after
server append and before ACK; explicit reconciliation observes one POST.
Losing the cache directory between POST and ACK still yields the verified
result. Both restored and live cursors reject concurrent edits to the same
text field, accept independent fields and keep detached timers detached.

`node --max-old-space-size=96 dist/replay-profile.mjs checkpoint 3262 100 10`
completed in 4.66 s cold, 195 MiB peak; restores including process lifetime
684–752 ms. This limits V8 old space only, not RSS. Node 24.0 (WASM fallback)
passed seven targeted crypto/restart tests. A synthetic Map/Set file also
round-tripped 26.13 → 24.0 → 26.13. This is not a promise of future V8 compatibility.

The smaller page allowed an earlier cut by count but not fewer KDFs for this
cycle. A fixed cap of 100 would reduce the theoretical 200-page ceiling from
100000 to 20000 operations. No host deadline was available to tune an adaptive
policy. Prefer the normal page size until target measurements justify a change.

### Authorized read-only test account · 1.1.0-dev.0

After [preflight](../live.md) (`LIVE_READ_MARKER_OK`), build with
`node scripts/build-replay-profile.mjs --test-account` and run
`NODE_TLS_REJECT_UNAUTHORIZED=1 node dist/replay-test-account.mjs --test-account --checkpoint`
three times. Each run removes its private temporary cache on exit via `finally`.
No POST. Local Node 26.13 against official SuperSync, not the original cloud host.

|Cold s|Argon2id s|Peak MiB|Warm ms|Three restarts including child process, ms|
|---|---|---|---|---|
|54.88|48.81|254.39|50.09|730, 727, 715|
|37.33|32.87|251.09|49.14|708, 707, 742|
|36.60|30.39|254.98|52.56|1720, 715, 721|

Cold: 3262 rows, 7 GETs, 211 salts/misses, 3051 hits. Median 37.33 s
versus historical 48.31 s; one run was slower. Checkpoint 138834 bytes.
All nine fresh processes matched the cold cursor (state, ordered seen, clock,
sequence and receipt metadata) via a private digest comparison. Two GETs,
17993 bytes, no replay or historical KDF. Median 721 ms; the slowest spent
1.25 s on HTTP. Includes process startup and exit, excludes host negotiation.

Separate end-to-end check: five isolated OpenCode `--standalone` launches,
local deterministic tool selection as in `test/clients.test.ts`, built stdio
server, read-only test account and shared temporary checkpoint. `list_tasks`
with `done:false, limit:1` returned the same open task cold (39.590 s) and
after restart (1.635 s). `get_today`, `get_server_status` and `sync_status`
passed in 1.825, 1.847 and 1.898 s respectively. Includes host startup;
the harness allowed 215 s. No DELTA or PAGE_LIMIT. The original session's
DELTA cause remains unknown. Temporary profiles and cache were removed.

### Acceptance gates · 1.1.0-rc.1

|Gate|Evidence and remaining gap|
|---|---|
|Correctness|Synthetic full/committed/resumed cursor and continuation checks pass, including same-field conflicts, duplicate IDs, gaps and new roots. Not every supported action has been interrupted at every page boundary.|
|Security|Authenticated files, wrong credentials, swapped files, unsafe modes, symlinks, oversized input and stale writers tested. No anti-rollback guarantee against a malicious server.|
|Compatibility|Pinned SP 20.4.0, schema 4; frozen 1.0 checksums unchanged. Cache off by default. Write mode always ignores partial progress.|
|Performance|Nine local test-account restarts under two seconds; cloud RSS budget unverified.|
|Cloud|No authorized original runtime, lifecycle probes or persistent-volume guarantee. External timeout, termination and PAGE_LIMIT cause remain unknown.|
|Release|[Local candidate](notes-1.1.0-rc.1.md), not published. Test-account timings above are from the development build.|

RC review found two recovery defects. Starting with a forced rebuild or pending
intent skipped the file generation read, disabling subsequent saves. The bypass
now reads the generation without decrypting the candidate. A truncated root
probe could contradict `hasMore`; inconsistent probes now fail with `GAP`.
Regression tests cover both cases. Node 24.0 and 26.13 each passed 525 ordinary
tests (19 conditional skips). The probe test checks stderr separately for the
Node 24 SQLite warning. Audit reported zero vulnerabilities, 873 denied calls
across 12 catalogs passed, and two local npm builds were byte-identical.

The RC read-only rerun passed marker checks twice. Cold 43.46 s, peak 256.03
MiB, warm 50.48 ms. Restarts took 769, 747 and 736 ms including process
lifetime. All three cursors matched; zero historical derivations or applications.

RC on disposable Compose: 539 tests passed, five conditional skips, 98.88%
line coverage. The installed package passed 16 tests including OpenCode and
Hermes in read-only and writable modes. Both pinned SP Web profiles (`base`
and `extended`) passed on the disposable server. Local RC regression complete;
the original session's failure and cloud limits remain unverified.

## 1.0.1 baseline (historical)

**Status: official SuperSync test journal measured from a local machine.
Argon2id dominates. No profile from the original cloud runtime.**
The reported `sync_status` returned `PAGE_LIMIT`, `lastAcceptedSeq=null` at
`latestSeq=3262`. Over 184.1 s the process used 170.6 s user and 34.2 s system
CPU (111% of one core combined). This is consistent with substantial compute.
HTTP 200 in 1.34 s for `limit=1` confirms access, not throughput for later pages.

## Official SuperSync results

Two independent processes, each verifying the marker and repeating the GET.
Read only. Both observed `first=1`, `latest=3262`, `snapshotVectorClock`
present and no gap. **All 3262 operations** downloaded and applied; cursor
accepted at 3262. The server did not substitute a later full state.

|Stage, ms unless indicated|Cold|Repeat|Restart|Repeat|
|---|---:|---:|---:|---:|
|GET / pages / bytes|7 / 7 / 4363208|1 / 1 / 116|7 / 7 / 4363208|1 / 1 / 116|
|To headers / body|1481.89 / 899.54|51.83 / 0.34|1307.57 / 929.90|50.99 / 0.33|
|JSON / contract|86.77 / 45.34|0.03 / 0.02|79.52 / 35.35|0.03 / 0.02|
|Distinct salts / hits / misses|211 / 3050 / 212|0 / 0 / 0|211 / 3050 / 212|0 / 0 / 0|
|E2EE including Argon2id|45129.46 / 44318.63|0 / 0|45251.94 / 44393.63|0 / 0|
|Apply including reducer|578.36 / 123.98|0 / 0|585.88 / 124.47|0 / 0|
|Validation / explicit clone / clock|4.71 / 0 / 61.65|0.06 / 0 / 0|4.57 / 0 / 66.27|0.06 / 0 / 0|
|CPU user / system|41588.66 / 4824.70|2.09 / 0|41681.02 / 4907.78|1.14 / 1.08|
|Process peak RSS, MiB|1502.40|1502.40|1892.16|1892.16|
|Wall|48309.90|52.50|48282.88|51.63|

Argon2id consumed 91.7–91.9% of wall time, about 209 ms per derivation.
Hit rate 93.5%, no legacy fallback. Only **one** repeat miss: a larger
in-process cache could save roughly 0.21 s, not 44 s. The cyclic eviction
scenario below **does not explain** this profile. Peak RSS is not live key size.

No `PAGE_LIMIT` here. Other costs held constant, about 830 ms per derivation
instead of 209 ms would reach 180 s: `(180 − 3.99) / 212` seconds.
This is a threshold, not a cloud measurement. Confirm the original failure
with `limit`, actual misses, CPU and KDF time in that environment.

## What the client reads

[SP 20.4.0 server](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-download.service.ts#L196-L267)
finds the latest eligible full operation (`SYNC_IMPORT`, `BACKUP_IMPORT`, causal
`REPAIR`). With `sinceSeq=0` it starts there inclusively. A nonzero cursor before
`REPAIR` may retain a prefix. `latestSnapshotSeq` is internal: the
[HTTP handler](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/sync.routes.ts#L169-L206)
logs it but does not return it. `snapshotAge` is not a sequence. Server snapshot
generation cannot reconstruct state from encrypted operations.

The [client](../../../src/client.ts#L321-L584) already uses this path without
`excludeClient`. `gapDetected` stops replay. Starting above 1 requires a full
state and `snapshotVectorClock` covering the author's counter. Continuity,
uniqueness, schema, E2EE and causality checks follow. For a stable contiguous
journal the count is `latestSeq − first.serverSeq + 1`, including the snapshot.
For 3262 this means 3262 starting at 1 or 63 starting at 3200. For a moving
tip or re-reads use `rows`, `applied` and `accepted`.

Sequential requests ask for 500 rows. The 180 s deadline is checked **before**
pages and operations, not during work already started. `PAGE_LIMIT` means
`deadline` or exhaustion of 200 pages (`pages`), shared across a `REPAIR`
restart. 64 MiB per page and 256 MiB total give **`RESPONSE_LIMIT`**;
the 30 s HTTP timeout maps to `NETWORK`. For a stable tip of 3262 the pinned
server needs ≤7 requests from zero. Deadline is the leading hypothesis, not a
trace result. `null` means no accepted cursor, not zero processed rows.

## Reproduction

Linux, Intel i7-10700, Node 26.13.0, `b4331d7` plus diagnostic scripts.
After `npm ci --ignore-scripts` from the repository root:

```sh
node scripts/build-replay-profile.mjs
# latestSeq, tasks, interleaved salt count, first sequence, page size
node dist/replay-profile.mjs lab 1 10000
node dist/replay-profile.mjs lab 100 100
node dist/replay-profile.mjs lab 1000 100
node dist/replay-profile.mjs lab 3262 100
node dist/replay-profile.mjs lab 3262 100 1 3200
node dist/replay-profile.mjs lab 3262 1000
node dist/replay-profile.mjs lab 3262 10000
node dist/replay-profile.mjs lab 3262 100 10
node dist/replay-profile.mjs lab 201 100 1 1 1
# Only with RAM headroom: reader peaked at 7.59 GiB plus generator.
# Expect a nonzero exit if the deadline is reached.
node dist/replay-profile.mjs lab 3262 100 101
```

The synthetic loopback server accepts GET only. Ciphertext generation in the
parent is excluded. One snapshot and `Update Task Ui` changes to one task, one
author. Clearing the generator cache between groups gives distinct salts with
fresh IVs. Unmodified Argon2id: 64 MiB, 3 passes, parallelism 1. Measures
`connect().pull` without MCP startup, queue or projection. Single observations,
not medians or an SLA. Timers add overhead. `headers` is time to response headers,
`body` includes reading and copying; both include server/client work, not pure
RTT. Bytes after HTTP decompression. CPU for reader only; RSS is process high-water.

### Cold start

Times in ms. HTTP = headers + body. Parentheses are nested, not additive.
`apply` includes operation checks and reducer; state validation covers schema and
`validate`. Clock includes causality checks and frontier updates. No explicit
`structuredClone` on the cold path for this workload. Other costs include JSON,
HTTP contract and loop bookkeeping.

|Ops / tasks / salts|GET / bytes|HTTP|hit / miss|E2EE (Argon2id)|apply (reducer)|Validation|Clock|CPU user + sys|Peak MiB|Wall|
|---|---|---:|---|---|---|---:|---:|---|---:|---:|
|1 / 10000 / 1|1 / 1754729|23.5|0 / 1|233 (221)|0|116.8|0.1|441 + 57|262|413|
|100 / 100 / 1|1 / 65429|16.1|99 / 1|225 (213)|11 (3)|4.7|0.7|261 + 30|208|266|
|1000 / 100 / 1|2 / 506473|20.0|999 / 1|271 (213)|74 (18)|4.7|4.8|448 + 39|236|407|
|3262 / 100 / 1|7 / 1619582|30.2|3261 / 1|367 (211)|189 (45)|4.6|10.4|746 + 79|251|664|
|63 / 100 / 1|1 / 47645|16.1|62 / 1|229 (219)|8 (2)|4.7|0.5|266 + 20|209|266|
|3262 / 1000 / 1|7 / 1773182|30.3|3261 / 1|387 (220)|208 (61)|25.2|9.9|834 + 75|252|732|
|3262 / 10000 / 1|7 / 3357182|36.6|3261 / 1|519 (213)|9641 (9376)|105.8|21.7|10666 + 121|327|10454|
|3262 / 100 / 10|7 / 1619582|30.7|3252 / 10|2291 (2089)|208 (47)|5.2|10.5|2505 + 299|798|2617|
|843 of 3262 / 100 / 101|2 / 506472|37.0|0 / 843|179752 (176883)|196 (33)|4.2|8.8|160487 + 19760|7773|180046|

**Reproduced `PAGE_LIMIT` on deadline.** Last row: 1000 downloaded,
843 applied, no accepted cursor. 101 salts in rotation, 843 derivations,
zero legacy attempts. The [cache](../../../vendor/encryption/session-cache.ts#L228-L274)
holds 100 entries and evicts the first in insertion order. Each next key
has already been evicted. Argon2id took 98.2% of wall time; HTTP took 31.49 ms
to headers and 5.47 ms for bodies. Byte limits do not bound WASM memory.
Peak RSS does not prove a leak; profile memory before considering parallelism.
Salt order is synthetic: 101 grouped salts are not equivalent to this cycle.
Similar cloud timing alone does not establish the same cause.

### Repeat reads

3262 operations, one salt. Rebuilding after one delta reads 3263 operations with
a warm cache; the new process sees the original 3262.

|Tasks|No changes|+1 (clone / validation / reducer)|Rebuild|Restart|
|---|---:|---|---:|---:|
|100|1.68|3.02 (0.28 / 0.77 / 0.09)|372|704|
|10000|7.04|79.67 (24.44 / 49.65 / 3.83)|10247|10528|

No changes still cost one GET and `validate`, no decrypt. The first delta
clones accepted state. One salt gives 3263 hits on rebuild, one derivation on
restart. With 10 salts rebuild took 399 ms with zero derivations, restart 2664 ms
with ten. A control with 201 single-row pages hit `pages` after 200 GETs in 407 ms.

## Why 1.0.0 missed this

The [benchmark](../../../test/performance.test.ts#L42-L126) varied **task count**,
not history: one snapshot followed by one delta. Vitest producer and reader
shared a cache: `encrypt` seeds the decrypt cache. Installed MCP ran separately
but still without a long tail. [RC results](performance.md): 10000 tasks,
first call 418 ms, repeat 13 ms; here one snapshot took 413 ms versus 10.45 s
with 3261 changes. Timing boundaries differ. Tests in 1.0.0 covered shared bytes
and a simulated `REPAIR` deadline, not the cost of thousands of real decrypts.
These benchmarks, `client.ts`, `state.ts` and `vendor/encryption*` did not
change between `v1.0.0` and `b4331d7`.

## Test account check

Only with separate authorization, [preflight](../live.md), an existing marker
and `SP_LIVE_WRITE_TESTS_ENABLED=false`. Create no diagnostic data. Never use a
personal account. The separate build reads only `.env.live`, not MCP settings.
Run twice in fresh processes only if the first run verified the marker:

```sh
node scripts/build-replay-profile.mjs --test-account
NODE_TLS_REJECT_UNAUTHORIZED=1 node dist/replay-test-account.mjs --test-account
```

Only the initial pull can precede marker verification. Stop on failure:
aggregates are available but the marker has not confirmed journal ownership.
Do not publish configuration or journal data. Compare `first`, `latest`,
`rows`, `applied`, `limit`, `headers`, `body`, `distinctSalts`, `misses`,
`legacyHits`, `argon`, `apply`, `validation`, CPU and peak RSS. Long legacy
ciphertexts can trigger an Argon2id attempt before PBKDF2 fallback; attempt
counts need not reflect how many keys the encrypting client used.

## Priorities after review

1. Repeat the profile in the original cloud runtime. Establish regression coverage across task
   count, tail length, key reuse and action type with repeated isolated runs
   on the target CPU.
2. Prioritize measuring standard Argon2id on the target CPU and comparing
   compatible implementations on test vectors, time and peak RAM. Do not start
   with a larger cache or parallel derivations. For repeated misses,
   evaluate bounded per-page deduplication preserving order and memory limits.
   This cannot help unique salts. Keep KDF strength and keys off disk. If
   reducers dominate, profile collection copies for specific actions and
   verify equivalent state after every operation. If HTTP dominates, measure
   per-page latency and useful bytes before changing download strategy.
3. Reuse the process and accepted cursor for repeat calls: incremental reads
   already work. Profile clone and validation cost for large states. Preserve
   checks and failure isolation.
4. Local persistence cannot shorten first-ever replay: use an eligible server
   full state or reduce replay cost. Consider protected checkpoints for frequent
   restarts only after measuring frequency and cost. A `seq` alone is insufficient:
   state, `seen`, clocks, conflict frontiers, journal binding, version and
   integrity checks are needed with safe full replay on uncertainty. A separate
   engine or increasing the timeout is not yet justified.
