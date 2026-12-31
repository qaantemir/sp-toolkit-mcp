# History before the original specification was recovered. These statuses are not the final results.

[Русский](../ru/e2e-historical.md) · [Documentation](README.md)

# E2E acceptance · reconstructed matrix

This is a **reconstruction**, not the original specification. Early materials did not include
its numbered table. The [baseline
report](readiness-history.md#historical-map-before-the-original-ids-were-restored) preserved
groups 01–02/04–05/07–09, 03, 06/10–12, 13–22, 23–28/30, 29, 31–36, 37, 38 and 39–40. **O**
means the objective maps directly to a number in the report. **R** means its position in a
group was reconstructed from [AGENTS](../../AGENTS.md), [features](features.md),
[architecture](architecture.md), the [SP catalog](research/operation-catalog.md), tests and
current requirements. **A** marks additional checks. All detailed steps are new. The numbering
does not prove equivalence to the missing original.

## How to read the evidence

**B** — [basic Web](../../scripts/browser.mjs), `npm run test:e2e -- "$sp"`,
**X** — `--extended`. Both use an isolated Compose, E2EE, original SP 20.4.0, [separate
writer](../../test/roundtrip.mjs), [SDK cycles](../../test/domains.mjs) and new stdio after browser
closure. **L** — [laboratory](../../test/lab.test.ts),
**C** — [protected cloud cycles](live.md), **A** — [real clients](clients.md),
**P** — [clean install](../../scripts/package.mjs). Instructions: [testing](testing.md). If not
explicitly stated otherwise: start with a valid database, entity types with a unique prefix,
fresh expectedSeq, separate D permission for destructive operations. For writes, a confirmed
transition is verified, not the HTTP status code. PASS refers to the stated criteria in the
line; it is not carried over to adjacent tools or environments. BLOCKED — incomplete
confirmation; FAIL — reproducible, unresolvable discrepancy.

|ID/source|Precondition|Action|Result and invariants|How and what verified|Conclusion|
|---|---|---|---|---|---|
|01 R|Inbox|Create task via SDK|One new ID, in project and active list|B taskCycle, C write-tasks|PASS|
|02 R|Open leaf|Modify title, text, estimate|ID and project are the same, fields match|B taskCycle, C collections 275–276|PASS|
|03 O|Task created in MCP|Renamed in SP|New MCP sees the same ID and new name|B and X WEB_ROUNDTRIP_OK, C web-roundtrip|PASS|
|04 R|Open task|Complete|isDone, one entry, membership preserved|B taskCycle, C write-tasks|PASS|
|05 R|Completed task|Open again|isDone=false without copy|B taskCycle, C write-tasks|PASS|
|06 R|Parent in Inbox|Add, detach, and attach child|parentId and subTaskIds are mutual; in a project there is only a root|X editing, C editing|PASS|
|07 R|Empty project|Create and rename|IDs and lists are preserved|B collections, C 272–273|PASS|
|08 R|Two projects|Move a leaf task there and back|Exactly one project owns the ID|B collections, C 277, 280|PASS|
|09 R|Own empty project, D|Archive, return, complete, open, delete|Flags and absence of project after cleanup|B collections, C 291–295|PASS|
|10 R|Task without date|Today, future day, move and removal|Dates and order in planner, after removal no duplicates|B domains, X planner, C planner|PASS|
|11 R|Open task list|Set/Remove deadline, move time, change reminder|Time and reminder are independent of deadline|B collections, X editing, C 281–286 and editing|PASS|
|12 R|Backlog enabled|Move to backlog and back|Separate lists, unchanged projectId|B collections, C 278–279|PASS|
|13 R|Own tag and task|Rename tag, link, unlink, and delete|Bidirectional membership; no orphaned ID|B and C domains|PASS|
|14 R|Project, D|Create, edit, read, delete note|Text, project, noteIds and absence after deletion|B noteCycle, A seq 2–4|PASS|
|15 R|Two notes|Move, pin, unpin, order|Project and order match SP|B collections, X editing, C 288–290|PASS|
|16 R|Planned task|Create a daily series, change the interval|Link to task, repeatEvery=3|B and C domains, get_recurrence|PASS|
|17 R|Series, D|Continue, skip day, pause and delete|Day in exceptions, after deletion no association|B and C domains|PASS|
|18 R|Two generators, one rule|Generate one occurring recurrence simultaneously|One task and one cursor across all clients|[L generatorRace](../../test/races.ts) yesterday→today seq 3→5 and today→tomorrow 5→7, two writers and cold replay|PASS|
|19 R|Leaf task with tag|Add a minute and request statistics|60000 ms per day, total and by tag|B and C domains, get_tag_stats|PASS|
|20 R|D, leaf|Replace, reduce, round time; start/stop timer|300000 ms after rounding; session counted once|X editing/timer, C editing/timer|PASS|
|21 R|Click-counter|Create, rename, set to 2, +1, −1, delete|History 3→2, built-in counters preserved|B and C habits|PASS|
|22 R|Completed leaf task|Move to archive and return|Exactly one copy and 60000 ms|B and C domains, get_archived_task|PASS|
|23 R|Leaf, D|Delete with exact title|No task and ID in project|B taskCycle and L retry read|PASS|
|24 R|Two tasks, D|Preview and four batch actions|Preview without recording, then two operations, correct order|X and C flows|PASS|
|25 R|Break on second element|Interrupt batch, restart and resume|Prefix accounted for, ID same, tail not started|L batch recovery via SDK|PASS|
|26 R|Two writers, shared seq|Deletion vs. renaming in both orders|Rejection of stale entry, one winner and relationships|L delete/update, zero-check of second client|PASS|
|27 R|Same seq, tag|Deletion against tag assignment in both orders|No dangling references, old POST rejected|L delete/add_tag_to_task|PASS|
|28 R|Two independent writers|Tree movement against child edit|No edit loss, no duplication, both clients converge|[L treeRace](../../test/races.ts), both order of reception, + cold replay|PASS|
|29 O|Undefined POST response|Abort POST and control GET, restore|Original ID, without repeating business action|L restart and re-read|PASS|
|30 R|Unsent task, second writer|Shift journal, sync_push, rebase and delivery|Rejection before rebase, task ID and entry preserved|X and C flows|PASS|
|31 R|Closed browser|Start new stdio process|Matches the last seq of restored journal|B 94, X 60 MATCH_COLD_STDIO|PASS|
|32 R|Invalid lab token|Load journal|AUTH, no state in response|L connection to real server|PASS|
|33 R|Incorrect password|Decrypt snapshot|DECRYPT, no open data|L second key|PASS|
|34 R|RO Mode|Direct write invocation|No registration and POST|SDK permissions and L, A discovery|PASS|
|35 R|RW without D|Remove by direct call|FORBIDDEN, journal is not modified|L restricted and SDK permissions|PASS|
|36 R|Outdated expectedSeq|Attempt to overwrite note|CONFLICT, text unchanged|A on both clients, seq 2|PASS|
|37 O|Clean directory|Install tgz, call server|Schemas available, test harness passes without server sources|P RUN_SP_LAB=1|PASS|
|38 R|Isolated profiles|Initialization, discovery, reading, writing, error, restart|Both clients have the same note lifecycle|A 4/4|PASS|
|39 R|Two original SP and MCP|Competing edits, synchronization, cold read|All three states, relationships and clocks are synchronized|[multi-web](multi-web.md) seq 4→9→10, 19 000 ms, Web A/B/C and stdio restart|PASS|
|40 R|Cloud with marker|Iterate through collections and verify the database|Only launch objects are removed; controlled data is preserved|C seq 272–295, independent menu 285, LIVE_DOMAINS_OK|PASS|
|41 A|Old task with a minute|Verify transition young → old|ID is only in old, time and labels match|B ARCHIVE_DB_MATCH 33, IndexedDB|PASS|
|42 A|Snapshot v1|Apply v3, read REPAIR v4|Settings migrated, cold state matched|L, B counter-value 29|PASS|
|43 A|New root with pending|Restore without loss or repeated POST|Original queue and verified result|L two REPAIR variants up to seq 3, [rejections](../../test/recovery.test.ts) on truncation and substitution|PASS|
|44 A|Active timer|Deletion, batch preview, child creation|Session remains available, seq remains unchanged|L and X timer|PASS|
|45 A|Two tags and projects|Reordering flat menu|Order matches in store and MCP|X menus, C menus|PASS|
|46 A|100/1000/10000 tasks|First pull, delta, rebuild, and queries|Matched volume and read results|[Test harness](../../test/performance.test.ts), 3 sizes|PASS|
|47 A|One archived leaf task older than a year with a note|Compress archive via NgRx SP|Note disappeared, relationships preserved, 60 000 ms and labels flush|[Web, IndexedDB and cold replay](research/archive-compress.md), seq 46|PASS|
|48 A|Two monthly series from January 31, annual series from February 29|Create eight instances and repeat each call|February 28/29, return to March 31 and February 29, 2036, without duplicates|[Local Web](testing.md#calendar-boundaries) seq 57|PASS|
