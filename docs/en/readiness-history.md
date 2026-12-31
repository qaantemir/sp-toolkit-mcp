# Historical checks before final assessment. These scores and gates no longer apply.

[Русский](../ru/readiness-history.md) · [Documentation](README.md)

# supersync-mcp 0.1.0-alpha.3 · NO-GO

**Historical rating 89/100** before recurrence changes (alpha.2: 80). Registry 52/142/164:
read, write, write with destructive operations permission. [Features](features.md) ·
[matrix](tool-matrix.md) · [ADR](architecture.md).

## Previous check alpha.3 before recurrence changes

- `check`, `lint`, `docs:check`, `git diff --check` passed. `npm test`: 439 successful, 16
  conditional skips. Full regression with all flags: **455/455**, 40 files, 171.10 s. V8:
  lines 99.43%, branches 97.36%, functions 99.20%. Client branches 97.33%, commands 98.06%,
  flows 93.69%, outbox 95.55%, server 93.93%. Child stdio is not included in the `main.ts`
  counter.
- [OpenCode and Hermes](clients.md) 4/4. [Installation of tgz](../../scripts/package.mjs): 105
  packages, 52 requests, 9/9 lab scenarios. Retried `npm pack`:
  `supersync-mcp-0.1.0-alpha.3.tgz`, 7 files, 234.3 kB, SHA-1
  `a7ebc8bac4f013602632cffa948b480cf425f292`.
- [Web](features.md#what-the-runs-establish): main 108, extended 117, [three
  writers](multi-web.md) 4→9→10, LWW and archive compression down to 46.
  [Cloud](implementation-progress.md): 48/52 on cleaned database, four positive cases on
  temporary objects. No isolated cloud verification for general settings.
  [Cascades](research/cascade-race.md) require real exclusive access; the flag does not
  provide blocking.

## Baseline

Before edits: `0.0.1-poc.0`, `npm run check` → 0; `npm test` → 0, two tests passed, one
skipped. After running the lab `RUN_SP_LAB=1 npm test` → 0, 3/3. There was a CLI and one
supported UI transition; a new task blocked reading. The current 47 points evaluated **a
different** read-only PoC scale. The first saved revision of development corresponds to
alpha.2. HEAD upstream upon re-verification — `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`, SP
20.4.0, schema 4. Other releases were not verified.

## Alpha.2 Results

- After fixing the race condition in the menu: `npm run check`, `npm run lint`,
  `npm run docs:check` passed. `npm run test:coverage`: 98 passed, 5 skipped (external clients
  and benchmark); lines 99.05%, branches 95.72%, client branches 96.28%.
- `RUN_SP_LAB=1 npm run test:pack` installed 105 packages in a clean environment, detected 38
  requests and passed the lab test. `npm pack` created `supersync-mcp-0.1.0-alpha.2.tgz`
  (SHA-1 `3dba9df1a22d7aa72ae96f91267270bddbbc1f57`).
- [Catalog](research/operation-catalog.md): 51 out of 132 declarations have literal matching
  in handlers. This are partial forms, not supported command counts.
- `npm test`: 97 passed, 6 skipped. Separate sequential execution of Vitest with RUN_SP_LAB,
  RUN_SP_CLIENTS, and RUN_SP_BENCH: 103/103 in 18 files after strengthening receipt
  verification. [OpenCode 2.4.5 and Hermes Agent 0.17.0](clients.md): 4/4, both modes,
  reading, notes, rejection, and restart. Not all tools are invoked by each client.
- [Compose](../../test/lab.test.ts): recovery after lost response, rejection on incorrect
  fingerprint, partial batch, cold REPAIR, independent menu change. The path from snapshot v1
  with misc settings through delta v3 to REPAIR v4 has been verified. The HTTP test harness
  checks all three previous versions; Web confirmed the delta v3 at sequence 29. Queue
  preservation has been verified during mismatch even after the next write.
- [SP Web](../../scripts/browser.mjs): two profiles completed `WEB_ROUNDTRIP_OK`, cold sequences
  94 and 60. These are two composite scenarios, not 40 independent runs.
- [Cloud](live.md): `--web` and `--web-roundtrip` confirmed read and reverse renaming through
  original SP. Out of 38 requests, 34 passed on a clean database; get_note, get_tag_stats,
  get_archived_task, and get_recurrence passed on created objects (60,000 ms for tag and
  archived task, interval 3 for recurrence rule). Domains, habits, editing, timer, planner,
  menus, and flows were executed. On collections at seq 222, SP updated the menu; at seq 223,
  a time move operation was accepted. After verification against the original receipt, a
  selective cleanup was performed up to seq 226. Cold replay: one welcome task aside from the
  marker. A repeated continuous cycle ran from 271 to 295: 23 own operations, independently
  verified menu entry at 285, and cleanup verification after cold start.

## Historical map before the original IDs were restored

Groups are taken from the previous report. Individual criteria, check method, and result for
each row — in the [reconstructed matrix](e2e-acceptance-matrix.md).

|ID|Evidence and gaps|
|---|---|
|01–02, 04–05, 07–09|[Web](../../scripts/browser.mjs), [domains](../../test/domains.mjs): creation, completion, return, projects, moves|
|03|Renaming SP → MCP locally and in the cloud|
|06, 10–12|Subtasks, level change, day, deadline, and backlog, moving between parents|
|13–22|Tags, notes, habits, recurrence, time, archive, recovery, and two recurrence generators|
|23–28, 30|Deletion, batches, retry by ID, two writers and rebase; no complete solution for deletion conflicts and relationships|
|29|POST and control GET break, retry without new ID in the laboratory|
|31–36|Cold SDK, closed browser, AUTH, DECRYPT, check destructive and reject stale entry|
|37|Install tgz into a clean directory, SDK and Compose|
|38|Real clients on isolated profiles, selected teams|
|39–40|Two SP Web and MCP, cold Web C; selective cleaning of cloud objects confirmed|

## Read Performance

[One run](../../test/performance.test.ts), local SuperSync. This is not a delay limit.

|Task|First pull, ms|Delta, ms|From scratch, ms|Average request, ms|RSS, MiB|
|---:|---:|---:|---:|---:|---:|
|100|20,01|11,12|8,29|0,044|243,23|
|1 000|47,83|26,80|266,70|0,195|342,11|
|10 000|488,17|132,94|424,63|1,031|267,08|

## Quality Gates

|Gate|Status|Reason|
|---|---|---|
|1 Baseline Readiness|PASS|Baseline version, contract, and regression are fixed|
|2 Write Engine|PARTIAL|Encrypted queue and result verification; no common conflict resolution|
|3 Functional Completeness|BLOCKED|Remaining in [roadmap](roadmap.md) and [function matrix](features.md)|
|4 Local Integration|BLOCKED|Current verification by original IDs — [matrix](e2e-acceptance-matrix.md)|
|5 Official SuperSync Integration|PARTIAL|Both directions verified on a subset, repeat collections completed|
|6 Original Client Compatibility|PARTIAL|Verification of selected fields, not the entire export and conflicts|
|7 Release Readiness|BLOCKED|Unfinished mandatory checks from previous gates|

## Historical Evaluation

Expert evaluation based on previous weights, not the percentage of successful tests.

|Category|Points|What limits the assessment|
|---|---:|---|
|Features|13/15|Partial recurrences, Today sections and additional entities|
|Entry|13/15|Not every intended delivery can be moved safely|
|Sync|13/15|Limited LWW, migrations, and recovery after truncation|
|Cloud|13/15|Incomplete independent verification, ownership constraints|
|Original client|9/10|One revision, limited concurrency scenarios|
|Tests|10/10|Restored 40 ID and coverage thresholds passed|
|Security|9/10|Cascade isolation depends on the operator|
|Architecture|5/5|Separates transport, replay, commands, local queue, and MCP|
|Documentation|4/5|Synchronized reference updated, historical evidence verification continues|

## Concurrent deletion · Compose

[Four races between two writers](../../test/lab.test.ts): deletion versus renaming or tagging in
both orders. The outdated POST received a CONFLICT, the queue was cleared after a definitive
rejection, cold read confirmed the winning operation and both sides' relationships. This is
not a merge of already-accepted conflicting entries.

## Recurrences, archive and timer

On seq 27–28, the daily rule instance and cursor update were verified. On seq 31–33, a
completed task from 22 days ago with 60,000 ms was created, delivered to a young archive, then
moved to an old archive. `ARCHIVE_DB_MATCH 33` confirms the ID, time, absence of duplicates,
and both labels in the IndexedDB original Web. Parent movement with children and session
merging were separately verified in unit tests. Removal of an active timer task, including the
dry-run package, and creation of a subtask were rejected in Compose. The cloud cycle `--timer`
was verified, including stop and cleanup.
