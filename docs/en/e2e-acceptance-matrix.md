# Acceptance tests · original specification IDs

[Русский](../ru/e2e-acceptance-matrix.md) · [Documentation](README.md)

## 1.0.0-rc.1 `cd684502`

For the candidate, **40 out of 40** were confirmed under the conditions listed below. 27–30,
32–33, and 37–38 via `test:pack` (16/16 with Compose and clients), 34–35 via
`test/permissions.test.ts` and direct stdio rejections in 12 profile-mode combinations. Client
contracts were additionally verified 24/24. All 23 Web profiles passed. For 26 and 39,
`multi-web` confirmed the clock and merge at sequence 9, restart and fresh Web at sequence 10.
For 31 and 36, `MATCH_COLD_STDIO` at sequence 108 and 117.

|ID|Cloud certificate RC|
|---|---|
|01, 07, 40|collections 2908–2930, independent cleanup 2930|
|02, 04–05, 06, 08, 10, 12, 17–18|write-tasks, editing, planner, backlog, audit 3009|
|09, 15, 19|domains, audit 2904|
|13|write between seq 2904 and 2908|
|20–25|habits, archive-tree, flows, audit 3064|
|11|workspace and extras, audit 3172|
|14|mcp-completion in two variants, audit 3091|
|16|local generator race between calendar and calendar-edges, audit 3252|
|03|Returning Web: creation of MCP 3259, renaming and 60 000 ms from SP 3260–3261, deletion and audit of 3262. New 21st writer: FAIL, see [conditions](live.md#candidate-100-rc1-cd684502).|

## Beta `819ae981`

On the installed archive `test:pack` 16/16 with Compose and clients: 27–30, 32–33, and 37–38.
For entries 34–35, `permissions.test.ts` and direct stdio calls on Node were verified (24/26).
For entries 31 and 36, cold comparison `MATCH_COLD_STDIO` was confirmed on sequence 108 and
117 (base and extended). For entries 26 and 39, `multi-web` confirmed concurrent changes and
merges on sequence 9, restart, and fresh Web on sequence 10. Total: 14/40 (26–39).
[Journal](implementation-progress.md). For entries 01–25 and 40, cloud results `47efb1f5` for
this archive have not been transferred.

## Beta `9e6979e5` · new minimal contract

New evidence: 27–30, 32–33 via the installed package with `test/lab.test.ts`, 34–35 via
`test/permissions.test.ts` and direct stdio calls, 37–38 via `test:pack` with clients. For 31,
additional cold verification with Web is required. Results from the previous revision below
are not carried over. [Details](implementation-progress.md).

## Beta `f309f9bd`

[Archive and runs](implementation-progress.md). For this beta, 14 out of 40 scenarios have
been confirmed across all required environments. Comparison does not transfer cloud evidence
from alpha or other betas.

|Original IDs|State|Evidence|
|---|---|---|
|01–25|BLOCKED|Each row requires C. There is no official SuperSync confirmation for this archive.|
|26, 39|PASS|`multi-web.log`: `MULTI_CONCURRENT_CLOCKS 9`, `MULTI_MERGED_MATCH 9`, `MULTI_RESTART_MATCH 10`, `MULTI_FRESH_WEB_MATCH 10`.|
|27–31|PASS|Compose `test/lab.test.ts`: both deletion and edit orders, lost response, retry by ID, restart queue, and cold replay.|
|32–33|PASS|`test:pack` with lab: denials `DECRYPT`, `AUTH`.|
|34–35|PASS|`test/permissions.test.ts`: direct calls without permissions; separate stdio on Node 24/26.|
|36|PASS|`base.log`, `extended.log`: `MATCH_COLD_STDIO 108` and `117`.|
|37–38|PASS|Installation of tgz and `test:pack` 16/16, including `test/clients.test.ts`.|
|40|BLOCKED|Targeted cleanup must be verified after the cloud runs on this archive.|

At this intermediate stage G2 was still open.

## Historical acceptance alpha.3

[Historical mapping and additional tests 41–48](e2e-historical.md). The number in the “Previous ID”
column indicates the closest coverage, not requirement identity. Previous tests 02, 09, 15,
17, 25, 27, 28, 36 remain as additional checks.

L — isolated Compose with E2EE and fresh expectedSeq, self-contained objects, D — separate
deletion permission and writer isolation for cascades. C — also requires [official account
with marker](../../scripts/live.mjs). L! — injections of failures, races, or invalid credentials
only in the laboratory. New process after browser closure — [Web
runner](../../scripts/browser.mjs). The result refers to the run after changing complete_task.

|ID|Scenario|Previous ID|Preconditions|Action|Result and invariants|Environment and test|Evidence|Status|
|---|---|---|---|---|---|---|---|---|
|E2E-01|Create project via MCP|07|Empty project|Create and rename|IDs and lists are preserved|[L+C](../../test/domains.mjs)|collections 1061, project deleted|PASS|
|E2E-02|Create task via MCP|01|Inbox|Create task via SDK|One new ID, in project and active list|[L+C](../../scripts/live.mjs)|write-tasks 1012, ID confirmed|PASS|
|E2E-03|Task modification through original SP|03|Task created in MCP|Renamed in SP|New MCP sees the same ID and new name|[L+C](../../scripts/cloud-browser.mjs)|LIVE_WEB_ROUNDTRIP_OK, 60 000 ms|PASS|
|E2E-04|Complete task via MCP|04|Open task|Complete|isDone, one entry, membership preserved|[L+C](../../scripts/live.mjs)|write-tasks 1012, isDone=true|PASS|
|E2E-05|Reopen task|05|Completed task|Open again|isDone=false without copy|[L+C](../../scripts/live.mjs)|write-tasks 1012, isDone=false|PASS|
|E2E-06|Creation and modification of subtasks|06|Parent in Inbox|Create a child, edit a note, move|parentId and subTaskIds are mutually dependent; in the project only the root exists|[L+C](../../test/domains.mjs)|editing 1108, archive-tree 1291|PASS|
|E2E-07|Move a task between projects|08|Two projects|Move a leaf task there and back|Exactly one project owns the ID|[L+C](../../test/domains.mjs)|collections 1061, move there and back|PASS|
|E2E-08|Task order change|10|Two roots in project|reorder_tasks|Order matches, set of IDs unchanged|[L+C](../../test/domains.mjs)|planner 1151, order verified|PASS|
|E2E-09|Creation and assignment of tags|13|Custom tag and task|Rename tag, link, unlink, and delete|Bidirectional membership; no orphaned ID|[L+C](../../test/domains.mjs)|domains 1037, mutual references|PASS|
|E2E-10|Task planning for different dates|10|Task without date|Today, future date, reordering and removal|Dates and order in planner, after removal no duplicates|[L+C](../../test/domains.mjs)|planner 1151, two dates|PASS|
|E2E-11|Working with deadlines|11|Open list|Set/Remove deadline, move time, change reminder|Time and reminder are independent of deadline|[L+C](../../test/domains.mjs)|workspace 1267–1268, extras 1335|PASS|
|E2E-12|Working with Backlog|12|Backlog enabled|Move to backlog and back|Separate lists, unchanged projectId|[L+C](../../test/domains.mjs)|backlog 1353–1362|PASS|
|E2E-13|CRUD note entries|14|Project, D|Create, edit, read, delete a note|Text, project, noteIds and absence after deletion|[L+C](../../scripts/live.mjs)|write 1002–1004|PASS|
|E2E-14|Creation of a recurring task|16|Scheduled task|Create a daily series, change the interval|Link to task, repeatEvery=3|[L+C](../../test/domains.mjs)|mcp-completion 1372, 1386|PASS|
|E2E-15|Change recurrence rule|16|Scheduled task|Create a daily series, change interval|Task link, repeatEvery=3|[L+C](../../test/domains.mjs)|domains 1037, interval 3|PASS|
|E2E-16|Prevent duplicate occurrences|18|Two generators, one rule|Generate the same occurrence concurrently|One task and one cursor across all clients|[L! + C (sequentially)](../../test/races.ts)|generatorRace, calendar 1315, retry without a write|PASS|
|E2E-17|Add spent time|19|Task with tag|Add a minute and request statistics|60000 ms per day, total and by tag|[L+C](../../test/domains.mjs)|write-tasks 1011, confirmed Web|PASS|
|E2E-18|Worklog Modification|20|D, leaf|Replace, reduce, round time; start/stop timer|300000 ms after rounding; session counted once|[L+C](../../test/domains.mjs)|editing 1108, rounding 300000 ms|PASS|
|E2E-19|Check statistics|19|Leaf task with tag|Add a minute and request statistics|60000 ms per day, total and by tag|[L+C](../../test/domains.mjs)|domains 1037, tag 60000 ms|PASS|
|E2E-20|Habit Management|21|Click-counter|Create, rename, set to 2, +1, −1, delete|History 3→2, built-in counters preserved|[L+C](../../test/habits.mjs)|habits 1076, database restored|PASS|
|E2E-21|Task archiving|22|Completed leaf task|Move to archive and return|Exactly one copy and 60000 ms|[L+C](../../test/domains.mjs)|archive-tree 1291, Web and IndexedDB|PASS|
|E2E-22|Archive recovery|22|Completed leaf task|Move to archive and return|Exactly one copy and 60000 ms|[L+C](../../test/domains.mjs)|archive-tree 1291, no second copy|PASS|
|E2E-23|Deletion of tasks and related entities|23|Tree, D and X|Remove tree with composition confirmation|No parent, children, and links in the project|[L+C](../../test/domains.mjs)|archive-tree 1290–1291, deleted and tagged|PASS|
|E2E-24|Bulk creation and task modification|24|Two tasks, D|Preview and four batch actions|Preview without write, then two operations, correct order|[L+C](../../test/domains.mjs)|flows 1124, order confirmed|PASS|
|E2E-25|Bulk deletion of test tasks|24|Two tasks, D|Preview and four batch actions|Preview without write, then two operations, correct order|[L+C](../../test/domains.mjs)|flows 1124, two deletions|PASS|
|E2E-26|Concurrent task editing|39|Two SP clients and MCP|Concurrent edits, sync and cold read|State, relationships and vector clocks agree across all three clients|[L!](../../test/multi-web.mjs)|MULTI_MERGED_MATCH 9, 19000 ms|PASS|
|E2E-27|Conflict of deletion and editing|26|Two writers, shared seq|Deletion versus renaming in both orders|Rejection of stale entry, one winner and relationships|[L!](../../test/lab.test.ts)|Compose: both orders, one winner|PASS|
|E2E-28|Operation retry|29|Uncertain POST outcome|Interrupt POST and verification GET, recover|Original ID, without repeating the business action|[L!](../../test/lab.test.ts)|Compose: retry without duplicate|PASS|
|E2E-29|Network interruption|29|Uncertain POST outcome|Interrupt POST and verification GET, recover|Original ID, without repeating the business action|[L!](../../test/lab.test.ts)|Compose: receipt recovered|PASS|
|E2E-30|MCP restart with unsent operations|30|Unsent task, second writer|Prepare task, restart, sync_push|Reject before rebase, task ID and entry preserved|[L!](../../test/lab.test.ts)|Compose: queue survived restart|PASS|
|E2E-31|Full local state recovery|31|Closed browser|Recover from snapshot and deltas in a clean process|Sequence, data, and relationships match|[L!](../../test/lab.test.ts)|7 groups: cold = warm, Web 108/117|PASS|
|E2E-32|Password check for incorrect encryption password|33|Incorrect password|Decrypt snapshot|DECRYPT, no sensitive data|[L!](../../test/lab.test.ts)|DECRYPT in the packaged version|PASS|
|E2E-33|Check invalid token|32|Invalid test harness token|Load journal|AUTH, no state in response|[L!](../../test/lab.test.ts)|AUTH in package|PASS|
|E2E-34|Check read-only mode|34|RO mode|Direct write call|No registration and POST|[L](../../test/permissions.test.ts)|52 names, direct calls rejected|PASS|
|E2E-35|Check denial of destructive operations|35|RW without D|Delete via direct call|FORBIDDEN, journal is not modified|[L](../../test/permissions.test.ts)|142 names, 22 denials|PASS|
|E2E-36|Check MCP operation when browser is closed|31|Closed browser|Start a new stdio process|Matches the last seq of the restored journal|[L](../../scripts/browser.mjs)|MATCH_COLD_STDIO 108/117|PASS|
|E2E-37|Installation of the built npm package in a clean environment|37|Clean directory|Install tgz, call server|Schemas available, test harness passes without server sources|[L](../../scripts/package.mjs)|105 dependencies, 16/16, catalogs 52/142/164/164|PASS|
|E2E-38|Connection and usage via OpenCode|38|Isolated profiles|Initialization, discovery, reading, writing, error, restart|Note lifecycle is identical in both clients|[L](../../test/clients.test.ts)|RO and RW, restart, set bin|PASS|
|E2E-39|Consistency after multi-client sync|39|Two SP clients and MCP|Concurrent edits, sync and cold read|State, relationships and vector clocks agree across all three clients|[L](../../test/multi-web.mjs)|MULTI_FRESH_WEB_MATCH 10|PASS|
|E2E-40|Verify test data cleanup|40|Cloud with marker|Run the collections cycle and check the database|Only objects created by this run are deleted; control data is preserved|[C](../../scripts/live.mjs)|CLOUD_WEB_MARKER_OK, CONTROL_AND_SETTINGS_JOURNAL_OK 1578|PASS|

[Cloud journal and unaccepted attempts](live.md) · [package and
regression](readiness-report.md). E2E-27 does not verify atomicity of cascade during addition
of a new child.
