# §11. Local Reliability

[Русский](../ru/reliability.md) · [Documentation](README.md)

## 24-hour soak of installed RC `cd684502`

28–29 December 2026, `beta-rc --soak 24`: **PASS**, 86 426 404 ms by the monotonic clock.
After migration, seq 3→2873: 2870 updates. Each step checked the second client’s read, an
empty queue and the exact POST count. After the final restart the last value and
`validate_state` were confirmed. The RC manifest matched before and after the run.

143 runs (seq 20–2860): SQLite 12 288 bytes in all runs, RSS of clients 124 932–141 500 and
124 316–143 484 KiB. Processes were restarted once per hour. Peak systemd memory usage was 2.8
GiB, swap 149.3 MiB; this does not represent RSS of a single client. SHA-256 `soak.log`:
`667e783ecf4423f421496781b1391f487e6294abe1d098a722663bea7cfba287`. Local 1.0.0 `dist/core.js`
and `dist/poc.js` byte-for-byte match the RC, only a version string has changed in
`dist/server.js`. Dependencies and configuration remained unchanged. Results apply to the
build; there is no separate daily run of 1.0.0.

## Installed packages and current local SuperSync

After launching Compose and building both tgz:

```sh
NODE_TLS_REJECT_UNAUTHORIZED=1 node scripts/upgrade-test.mjs --soak smoke
NODE_TLS_REJECT_UNAUTHORIZED=1 node scripts/upgrade-test.mjs --route beta-rc --soak 24
```

For the extended run replace `24` with `72`. The lab binds to loopback. After migration
checks, two clients of the target version with different IDs alternate writes while the other
client reads. Processes restart hourly. Checks cover final titles, sequence, POST count, queue
and final validation after restart. Any error ends the run. `SOAK_PASS smoke` does not count
as a full day. The lab account remains in Compose. Do not restart the lab until measurement
ends. Measuring RSS requires Linux with access to `/proc/<pid>/status`. `RECOVERY` records
startup time including recovery and SQLite size. `SOAK` records elapsed seconds, journal
position, both processes’ RSS in KiB and main SQLite file size in bytes (excluding WAL).

## Isolated replay

From the root with dependencies set by lock file, one profile at a time:

```bash
node scripts/reliability.mjs smoke
node scripts/reliability.mjs property 11001
node scripts/reliability.mjs stress 11001
node scripts/reliability.mjs 24h 11001 > soak-24h.log 2>&1
node scripts/reliability.mjs 72h 11001 > soak-72h.log 2>&1
```

For long-running runs, store the log outside of Git, alongside a revision, changes to the work
tree, and machine limits. Do not put the host to sleep. Start with smoke, then property and
stress tests. Long-term replay for exploratory purposes. Mandatory 24-hour two-client soak
tests are performed after freezing RC, not after each beta.

`property 11001` now performs eight independent sequences of 1024 operations with seed
11001–11008. On revision `fdff47f7`, 8192 model comparisons matched: 2196 tag additions, 1964
tag deletions, 1818 membership saves, and 2214 absence saves. Headers of all tasks, projects,
and task order were verified, both sides of tag relationships, and uniqueness of reverse
lists. 512 references to missing tags were rejected without mutation; equality after JSON
reconstruction was verified. Discrepancies: 0. The generator covers only LWW patch operations
for tasks, not all types of operations. A regular Vitest without variables runs 64 steps
without pauses.

## Load and criteria

A single test process holds 64 synthetic tasks in memory (stress: 10 000). The seed is a
uint32, default 11001. At each step the generator picks a task and tag membership and changes
the title via a TASK LWW patch. After `apply`, the test checks `validate`, titles and tags for
**all** tasks against an independent Map/Set model, reciprocal membership with no duplicates,
and project task order. Before each 16-step block it checks `REFERENCE` rejection for a
missing tag, unchanged input after rejection and recovery via JSON and `snapshot.parse`.

Smoke (2 s) and soak use one cycle with a 100 ms pause after each operation. Property and
stress perform a fixed number of steps without pauses. A repeat with the same seed and size
reproduces the sequence until `count` successful steps are achieved; on error, verify the next
step. The duration of the temporary run in operations depends on the machine. Automatic
reduction of counterexamples is not available.

Exit codes 0 and `pass` are required after full profile completion. The threshold for
selective RSS process monitoring is strictly below 1 GiB; for temporary profiles, a minimum of
1 operation per second on average over the specified interval. In the log, `start`, every
minute `heartbeat`, at the end of `pass` or `failed`; memory in bytes. In case of hang, the
external timeout is set to duration plus 5 minutes. Failures without `pass` are not counted.
Compare heapUsed and peakRss by clock hour; RSS alone does not prove the absence of memory
leaks.

## Actual Short Run

Node v26.13.0, Vitest 4.1.12, Linux, UTC, seed 11001. Short profiles were run in parallel;
cycle time without Vitest execution, not the benchmark speed.

|Profile|Steps|ms|Peak RSS, bytes|Status|
|---|---:|---:|---:|---|
|smoke|20|2030|152219648|PASS|
|property|4096|906|206503936|PASS|
|stress|64|2177|293838848|PASS|
|24h|859416|86400079|205873152|PASS, investigative replay beta, seed 11001|
|72h|—|—|—|Did not start|

In the daily replay on 64 tasks, the maximum interval between writes was 60.101 s. The median
`heapUsed` for the first and last 60 heartbeat samples was 48.15 and 58.52 MiB, respectively.
These measurements do not prove the absence of memory leak. The hash of the sources at startup
was not recorded; this is not Soak RC.

`npm run check` and point oxlint passed. The test is isolated in memory: no network, live,
E2EE, outbox, process restart, and independent SP. Stress measures state size, not client
concurrency. This is a verification of a specific replay transition, not confirmation of full
MCP reliability or passage through integration gates.
