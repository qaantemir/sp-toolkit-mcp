# Verification history and accepted limitations

[Русский](../ru/implementation-progress.md) · [Documentation](README.md)

Short build identifiers below are archive SHA-256 prefixes. The [production](readiness-report.md)
and [publication](release/public-release-readiness.md) assessments apply to 1.0.0 only.

## 1.3.0-rc.1 · final regression

Compose including benchmarks: 555 passed, 4 skipped, 98.89% line coverage.
Installed package including OpenCode and Hermes: 18/18. SP Web: 23/23.
After 14 profiles the temporary filesystem quota prevented building the calendar
test helper. The remaining nine passed using a different build directory.

## 1.3.0-dev.0 · local verification

After review, isolated Compose passed 553 tests with 5 skipped and 98.89%
line coverage. The installed package passed 18/18 lab and client checks.
Separate recovery checks verified that a resumed copy uses the confirmed
parent and child IDs and that a restricted profile cannot retrieve the batch.
SP Web passed `archive-tree`, `extended`, `base` and `planner` after review.
The Web store confirmed child order and parent links. The planner scenario
moved two tasks between projects and scheduled both for a future date.

### Before review

Isolated Compose: 551 passed, 5 skipped, 98.92% line coverage. The installed
package passed 18/18 lab and client checks, including OpenCode and Hermes.
The [recovery tests](../../test/recovery.test.ts) cover a lost tag acknowledgement
during copying and reconciliation by operation ID without a second copy.
SP Web passed `archive-tree`, `base` and `extended`. The [tree scenario](../../test/domains.mjs)
checks child order, batch edits, completion, reopening and archiving two roots together.
This browser run preceded the final batch profile and protected-title checks.

## 1.2.0 · published

[npm](https://www.npmjs.com/package/sp-toolkit-mcp/v/1.2.0) ·
[GitHub Release and checksums](https://github.com/qaantemir/sp-toolkit-mcp/releases/tag/v1.2.0).
The [release run](https://github.com/qaantemir/sp-toolkit-mcp/actions/runs/53241828100)
passed verification and lab tests, then failed on HTTP 404 after npm accepted
the upload. Once available, the public archive matched the approved bundle
byte for byte and `npx` reported 1.2.0. The GitHub release was completed manually.
The figures below belong to the RC.

## 1.2.0-rc.1

Isolated Compose: 545 tests passed, 5 skipped, 98.88% line coverage.
The installed package passed 18 checks including OpenCode and Hermes.
SP Web: `base` and `extended` passed. After exhausting the disk quota,
`extended` needed a relocated temporary build and the relative translation
path restored. SuperSync tests covered both orders of task creation and
project archival or completion. [Concurrency limits](release/notes-1.2.0.md).

## 1.0.0 and RC

The 24-hour service completed successfully: `SOAK_PASS 24 2873 86426403.90062399`. Ordinary
suite: 512 passed + 19 skipped, then a full run of 531/531. Migrations to stable: 12/12.
Installation checks: 16/16 on each Node version, identical archives. G8.1 passed separate
manual review; the strict FAIL on row 720 stands. [Result](readiness-report.md): G1–G9 PASS
within the agreed scope, 95/100. No publication.

The RC pinned the API snapshots in `docs/release/api-1.0.sha256` and CI. The [independent
audit](release/security-audit.md) findings were resolved, including switching the diagnostics
account by changing the configuration object. Node 24/26 builds were byte-identical; repeating
npm pack in the working repository produced identical output. 531/531 on each version, 98.93%
lines, 97.07% branches, test:pack 16/16, direct denials 873/873. Beta→RC 6/6. A short soak
passed but did not count towards the 24-hour check.

Details: [permission management and agents](release/g8-assessment.md), [Web profiles and cloud
checks](e2e-acceptance-matrix.md), [cloud check journal](live.md),
[migrations](release/upgrade-test.md), [long-running run](reliability.md) and [audit
corrections](release/security-audit.md).

## Regressions before RC

### Cold import of recurrence rules

On `f3eea774` OpenCode full v3 matched Web from 03–05, 07–17; discrepancies were found for
tasks 18 and 19 in `taskRepeatCfg.monday`. In SP 20.4.0
[`_fixTaskRepeatMissingWeekday`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/validation/data-repair.ts),
missing weekdays are filled with `false`. All seven flags for WEEKLY recurrence rules have
been added to outgoing rule creation. Web comparison remains strict. 21 recurrence tests
passed. Archive for replay of tasks 18 and 19:
`1a8f286ca2e4386849f58409c2ed6e6e570719b56170c59246fd091ab2b01bc1`. Full Web on this archive:
23/23, including `after-completion`, `mcp-completion`, `calendar-edges`, and `multi-web`.
OpenCode and Hermes full v3 on this archive: task 18 (creation, seq 1→2) and task 19 (reading,
seq 2→2) matched the original Web, including `taskRepeatCfg`. Limits were respected. Existing
rules from old journals remained unchanged. Full `test:coverage -- --maxWorkers=4` with
Compose, clients, and benchmark: 506/506 in 48 files, 129.20 s. Lines: 98.92%, branches:
97.04%. On the same `1a8f286c`: 16/16 installed-package checks passed, local registry and
`docs:check` passed. Upon `--stale-backup`, the repeated `stop_timer` is denied until POST,
seq 1→2→3→3.

## Checking the window between the final GET and POST

Replay test `concurrent tree membership, independent balances and delayed stop` passed: two
child move and removal sequences, four independent time variants, and stop after renaming.
Additionally, in two experiments the server accepted adding a child and removing the previous
parent after cursor verification. The new `CASCADE_CONFLICT` blocks delivery and preserves the
queue, including during cold start. Therefore, for [cascades](security.md#deletion-race) a
single exclusive writer is required.

## Previous lab and cloud results

- Queue: SQLite, one unconfirmed operation per device. Concurrent processes, access mode,
  token replacement denial, and network loss before and after reception have been verified. A
  replay of an identical call verifies the ID and ciphertext. A request with later
  modifications requires update. Token change requires verification of the old queue.
- Competition: merging clocks for independent text fields and positive delta times. All other
  intersections are blocked; full resolution is not yet available.
- Local SP: verification up to seq 59; archive/restore of isolated leaf task, daily
  recurrence, CRUD of tag and assignment, Today. In the cloud `--domains` 20 operations were
  processed, including positive get_tag_stats (60000 ms), get_archived_task (60000 ms),
  get_recurrence (interval 3). Cleanup was verified after cold read.
- OpenCode and Hermes: 4/4 isolated tests, including write and restart.

- Local SP up to seq 88: projects, task and note moves, deadlines, time shifts, and six
  counter commands. In the cloud, after a conflicting entry in projectTree, the cycle
  continued by ID from the journal, and cleanup was verified. `--habits` passed.
- `--web-roundtrip`: MCP created a task, SP Web read and renamed it, the new MCP confirmed the
  result. Control tasks are preserved, the test task was deleted.
- Compose: partial batch with POST failure on second attempt, restart, retry by ID,
  verification of absence of third element, denial of deletion without permission, and
  cleanup. `list_devices` passed in Compose and in the cloud (`--queries`: 34 successes, 4
  denials due to missing objects, positive cases separately).

- `--extended` up to seq 49: hierarchy, reminders, notes, time adjustments, deferred creation
  and move to new cursor, batches, timer, task and day order. `--editing`, `--flows`,
  `--timer`, `--planner` confirmed in the cloud with cleanup. SP Web rejected negative
  syncTimeSpent. Time spent replacement replaced with standard Remove time spent and
  re-verified before sending to the cloud.
- Cloud replay `--collections`: transitions in backlog and back are accepted. A second race is
  detected when menu sequence 137 is written in parallel and schedule sequence 138 is
  canceled. After fixing, verification of APPLIED_REFRESH is performed, only own tasks and
  projects are removed. This replay is not counted as a continuous cycle passage.

- Two SP Web profiles completed up to seq 89 and 60 with independent reading after restart.
  `skip_occurrence`, `reorder_tasks`, `reorder_projects`, `reorder_tags` were verified,
  including SP's own menu initialization. `--domains`, `--planner`, and `--menus` passed in
  the cloud. `--flows` confirmed rejection of outdated delivery, task move not yet sent, and
  ID preservation after second writer entry.
- Confirmed cold replay of encrypted REPAIR with seq > 1 on the own loopback user. Snapshots
  were not delivered in the cloud.

- Verification of receipt during recovery now checks the result at the operation step.
  Compose: the modified hash does not remove the entry from the queue even after a second
  writer creates a new note. The menu entry is separately replayed before note creation. In
  the cloud `--flows` passed, `--collections` was halted at seq 223 after menu 222. After
  fixing, the previous ID was confirmed, local objects were cleared up to seq 226, protected
  tasks were verified and cold read performed. The continuous cycle remains open.
