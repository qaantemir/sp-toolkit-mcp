# MCP tool coverage · original 162 tools and additions up to 164

[Русский](../../ru/research/tool-evidence.md) · [Documentation](../README.md)

After the historical snapshot below, [Compose](../../../test/lab.test.ts) checks covered all 52
reads through both transports and intermediate write effects (9/9). `get_server_status` and
`list_restore_points` were checked in [unit tests](../../../test/devices.test.ts), stdio,
Compose, [Web](../../../test/roundtrip.mjs) and the cloud. The unit test gaps were closed in
[commands](../../../test/command-contracts.test.ts) and [recovery](../../../test/recovery.test.ts).
See the [run log](../implementation-progress.md) and [matrix](../tool-matrix.md) for results.
The tables below preserve the original scenario labels used by the generator.

Static map for `0.1.0-alpha.3`. Each row identifies a **path to a call the scenario requires
to succeed**. It does not show whether a particular run reached that call or whether its
results matched. Compiling this map did not require running builds, tests, clients or external
environments.

|Profile|Number of different names on the positive path|What limits the output|
|---|---:|---|
|Compose, stdio / SDK InMemory|162 / 162|Including calls with response-only verification. SDK — during full startup without `SP_LAB_ENTRY`.|
|Local SP Web: main / `--extended`|62 / 72|Together 112, with additional profiles 143. A call during Web testing does not imply verification of its response with SP.|
|Live `--queries`|50 attempts, 4 acceptable denials|On path without other errors from 46 to 50 responses without error.|
|Live `--web` as the first flag|3|Reads the marker, checks the state and cursor for comparison with SP.|
|Live, merging cycles of writes with their control reads|up to 142|Of these, 111 additional tools, `reorder_boards` depends on original boards. For domain cycles with optional `--web` — up to 141 names, including 110 additional.|
|OpenCode / Hermes|8 / 8|Each has 4 in read-only and the same 4 plus another 4 in read-write. Schemas are verified across all 162.|

Base count: [registration and dispatcher](../../../src/server.ts#L11), [49
requests](../../../src/queries.ts#L183) + `list_devices`, [95
commands](../../../src/commands.ts#L137) + [17 composite and local
operations](../../../src/flows.ts#L43). Key sets match [examples / writeExamples /
extendedExamples](../../../test/examples.ts) — 50 + 11 + 101. The last 112 are available only in
read-write mode, including three reads of local state. Full registry access requires
permission for destructive operations; sending `delete_task`, `batch_delete_tasks`,
`delete_project`, `delete_tag`, and `archive_task` also requires a check for
`SP_EXCLUSIVE_WRITER` [in the client](../../../src/client.ts#L628).

## Reading the tables

- **stdio / SDK** — [Compose](../../../test/lab.test.ts#L24) only: a child MCP process via
  [StdioClientTransport](../../../scripts/mcp.mjs) or MCP via `InMemoryTransport`, respectively.
  **C**: call with response checks (e.g. `isError`, `seq`, shape, ID or receipt). **V**: at
  least one cycle also verifies a field, membership, order or effect by reading. **E**: only
  the end result or counters for a chain are checked, not the individual effect. The strongest
  check in the profile is shown. A successful `dryRun` is not a write.
- **Web** — local profiles with a successful MCP call. **Q** — live `--queries` only,
  including the mandatory marker check; `?` means an error can count as `NEGATIVE_ONLY`.
  **live** — other main cloud scenarios. A `?` after a profile code means a conditional call.
  **OC / HA** — OpenCode / Hermes: `S` = discovery and schema only, `V` = also called and
  verified, `V−` = a server rejection was tested as well. `—` means no corresponding path was
  found.
- **unit** — positive and negative paths without Compose or external clients. `file:number`
  refers to `test/file.test.ts`, at the call or start of the block. No prefix: query
  invocation, `commands[name].prepare` with action/state checks or `execute`/`runFlow`. `d` =
  only the domain function at that location. `recovery` uses a [local HTTP
  harness](../../../test/recovery.test.ts#L17), not a real SuperSync server. Incoming actions
  alone, mocked responses or names in a queue do not count as calls. Common permission and
  schema rejections are listed separately.

### Which calls are made

1. **Compose** (`RUN_SP_LAB=1`): [stdio](../../../test/lab.test.ts#L206) runs all 50 read
   examples (`seq:1`, `isError:false`), then N and T. The [SDK](../../../test/lab.test.ts#L276)
   checks the catalog size and calls 11 `writeExamples`, verifying IDs, `confirmed`, `seq` and
   the POST count after losing the first response. [Seven groups](../../../test/lab.test.ts#L666)
   run `domains` over stdio, then via the SDK on another database, where `menus` also runs all
   50 queries. `afterAll` compares the call sets with 101 keys in `extendedExamples` only when
   `completed === groups.length`. The [counter](../../../test/domains.mjs#L65) excludes errors,
   `dryRun` and `sync_now` without an ID. It records the name before checking fields. Positive
   paths in this map were identified from the groups and the modules they call. Compose passes
   an empty `verify`. The second writer in `flow` opens a separate stdio process even in SDK
   mode. Direct calls to `execute`, `runFlow` and `connect` in race tests do not count as MCP
   calls.
2. **Package and ordinary stdio test**: at the time of this assessment
   [test:pack](../../../scripts/package.mjs#L37-L59) without `RUN_SP_LAB=1` checked only the read
   catalog and annotations. With `SP_LAB_ENTRY` the second SDK pass over seven groups is
   skipped, not all in-process tests. Against the [synthetic HTTP
   server](../../../test/stdio.test.ts#L51), stdio actually calls all 50 queries and checks
   `seq`, absence of leaks and GET. This is separate from Compose.
3. **OpenCode** (`sp_`, [local model response](../../../test/clients.test.ts#L101)) and
   **Hermes** (`mcp_sp_`, [Python registry.dispatch](../../../test/clients.test.ts#L334)) are
   enabled separately via `RUN_SP_CLIENTS=1`. [Catalog
   verification](../../../test/clients.test.ts#L20) matches exact names and AJV schemas against
   examples, including extra and missing fields. [Calls to both
   clients](../../../test/clients.test.ts#L371): `get_task`, `get_planner`, `sync_status`,
   `list_notes`; in read-write mode also `create_note`, `get_note`, `update_note`,
   `delete_note`. They verify reading after restart, conflict on stale edit, content
   immutability after rejection, and list retrieval. Rejections: `get_planner` →
   `INVALID_PARAMS`, `update_note` → `CONFLICT`, `get_note` → `NOT_FOUND`.

**Negative calls beyond unit tests.** [Permissions](../../../test/permissions.test.ts#L7):
read-only calls to all 112 additional tools must return `UNKNOWN_TOOL`. Calls to the 22
`protectedTools` in read-write mode without destructive permission must also return
`FORBIDDEN` before network access. With full permissions this test checks annotations, not
write success. In Compose stdio, an extra key triggers `INVALID_PARAMS` for all 162 tools: [50
queries](../../../test/lab.test.ts#L209), [8 tasks](../../../test/note-cycle.mjs#L12), [3
notes](../../../test/note-cycle.mjs#L62) and [101 other tools](../../../test/domains.mjs#L149).
Notes have separate [permission, version and ID checks](../../../test/lab.test.ts#L226). Other
cases include `sync_push` on conflict, rejections of `delete_task`, `batch_delete_tasks`
(preview) and `create_subtask` with an active timer, rejection of `archive_task` without
permission, [partial `batch_create_tasks`](../../../test/lab.test.ts#L594) and [cascade conflicts
in three calls](../../../test/races.ts#L196). These paths do not replace checks of successful
outcomes.

### Scenario key

Codes in the **live** column indicate the initial flags from `scripts/live.mjs`. In **Web**,
the same codes refer to the corresponding single-profile scripts `scripts/browser.mjs`, while
`0` and `ext` denote composite profiles. The Compose column enables identifying the group in
which a name is invoked, based on the cycle code. General reads and nested cycles are listed
below.

|Code|Cycle and entry point|Compose|Local Web|
|---|---|---|---|
|N, T|[`--write` (notes), `--write-tasks`](../../../test/note-cycle.mjs#L5)|stdio: both loops; SDK: `writeExamples` loop|0|
|dom|[`--domains`](../../../test/domains.mjs#L382)|core|0|
|col|[`--collections`](../../../test/domains.mjs#L437)|core|0|
|hab|[`--habits`](../../../test/domains.mjs#L475) and [stopwatch/reverse counter](../../../test/habits.mjs#L13)|core: counter; extras: two other types|0, hab; in x only two other types|
|edit|[`--editing`](../../../test/domains.mjs#L489)|extended|ext|
|flow|[`--flows`](../../../test/domains.mjs#L554)|extended|ext|
|timer|[`--timer`](../../../test/domains.mjs#L743)|extended|ext|
|plan|[`--planner`](../../../test/domains.mjs#L663) and [day move](../../../test/planner-transfer.mjs#L3)|extended: main; extras: move|ext, plan; move only in x|
|menu|[`--menus`](../../../test/domains.mjs#L731), dynamic `create_`, `reorder_`, `delete_` for `tag` and `project`|menus|ext|
|fold|[`--folders`](../../../test/domains.mjs#L703)|menus|ext, fold|
|back|[`--backlog`](../../../test/backlog.mjs#L4)|menus|ext, back|
|ws|[`--workspace`](../../../test/domains.mjs#L344), [boards](../../../test/boards.mjs#L50), [sections](../../../test/sections.mjs#L3)|workspace|ws|
|tree|[`--archive-tree`](../../../test/domains.mjs#L295)|workspace|ws, tree|
|sess|[`--archive-tracking`](../../../test/domains.mjs#L258), locally only, `seq === 1`|archive-tracking|sess|
|cal|[`--calendar`](../../../test/domains.mjs#L201)|calendar|cal|
|met|[`--metrics`](../../../test/metrics.mjs#L4)|workspace|ws, met|
|x|[`--extras`](../../../test/domains.mjs#L164), [links](../../../test/attachments.mjs#L3); local settings only|extras|x|

**Local Web.** [Select branches](../../../scripts/browser.mjs#L280) and [group
composition](../../../scripts/browser.mjs#L517): `0` — without flag, `ext` — `--extended`,
`multi` — [separate `--multi-web`](../../../test/multi-web.mjs#L107). Shortcuts for repeated
calls:

- `cmp` — all profiles except `--web-only`: [dynamic
  `list_${key}s`](../../../scripts/browser.mjs#L233) performs verification of the number, ID,
  order, and titles of tasks, projects, and tags. This also includes the entire set of `--lww`
  calls, plus cold `sync_status`.
- `rt` — all except `--lww` and `--multi-web`, including `--web-only`, `--bulk` and
  `--keyboard`: the [local reverse path](../../../scripts/cloud-browser.mjs#L398) calls
  `sync_status`, `create_task`, `get_task`, `delete_task`. `--web-only` stops here. `--bulk`
  and `--keyboard` add `cmp`. `all` means every listed profile. UI, NgRx and [direct POST from
  roundtrip](../../../test/roundtrip.mjs#L95) actions alone are not MCP calls.
- [After commands](../../../scripts/browser.mjs#L415) the test compares [NgRx and replay
  projections](../../../scripts/browser.mjs#L134), including tree and order for menus and
  [IndexedDB for archives](../../../scripts/browser.mjs#L456). In `rt`, deletion checks `seq`
  after a read without a subsequent SP comparison. `multi` also checks the 19 000 ms total,
  relationships and clocks after concurrent edits. `·` beside a name means local queue or
  timer with no separate SP comparison. Compound changes are compared after a group of
  operations, not after every delta.

**Live.** [Login and `--queries`](../../../scripts/live.mjs#L134), [select
mode](../../../scripts/live.mjs#L253), [isolation](../../../scripts/live.mjs#L281) and
[cleanup](../../../scripts/live.mjs#L534):

- `init` — `search_tasks`, `validate_state` twice with a restart in each mode. `web` —
  standalone `--web` adds only `sync_status`. `iso` — common reads before or after a write,
  including N, T and `R` (`--web-roundtrip`). `groups` — common to all 15 domain flags from
  `dom` to `x` in the index, except `sess`.
- Only these 15 groups accept `--web` as the **second** flag. [Comparison with
  SP](../../../scripts/live.mjs#L430) checks the baseline and calls `verify` after writes via a
  [separate pull and comparison with NgRx/IndexedDB](../../../scripts/cloud-browser.mjs#L228).
  This does not compare the results of every query. After the first mismatch the test skips
  further comparisons to allow cleanup and returns the error at the end. `·` marks a call with
  no remote effect. For `sync_now` a remote effect is checked only when an ID is supplied.
- [R](../../../scripts/live.mjs#L367) — creation via MCP, renaming and adding a minute **from
  SP**, check `get_task` and deletion via MCP. This does not involve calls to `update_task` or
  `add_time_spent`. In [T](../../../scripts/live.mjs#L502) task fields are read after each
  change, in N the content is verified and the list of notes is returned. Neither N nor T has
  a watcher `--web`.
- In Q, `data` and a single `seq` are verified; `get_task` also receives a marker title.
  `get_note`, `get_recurrence`, `get_archived_task` receive literal IDs `n`, `r`, `a`:
  `NOT_FOUND` is allowed. `get_tag_stats` allows `INVALID_PARAMS` only for `TODAY`. All four
  have separate positive branches for created objects. For `g` and `h`, IDs are selected from
  lists; the absence of a matching object does not allow skipping the request entirely.
- [In `ws`](../../../test/domains.mjs#L344), the live test skips `reorder_boards` when the
  initial board list is nonempty. The [panel title](../../../test/boards.mjs#L49) is changed and
  restored independently of reordering. [In `edit`](../../../test/domains.mjs#L533), a temporary
  project is needed only for Inbox notes. Ordinary live isolation requires empty notes.
  `list_menu` outside `fold` is possible during [independent menu
  initialization](../../../test/domains.mjs#L41). A baseline mismatch, unrelated objects,
  occupied dates or sync failures can stop the cycle before later calls.
- Service branches above the table: [`--counts` / `--task`](../../../scripts/live.mjs#L214) read
  `list_tasks`; [`--inspect-domains`](../../../scripts/live.mjs#L155) — `list_recurring_tasks`
  and `list_tasks`. [`--recover-domains`](../../../scripts/live.mjs#L49) requires an exact log
  prefix: besides isolation, `list_tags`, `list_projects`, `sync_status`, the remainder —
  `get_task`, `get_recurrence`, `pause_recurrence`, `delete_recurrence`, `unschedule_task`,
  `delete_task`. This is [selective cleanup](../../../scripts/live.mjs#L348), not a new full
  cycle.

## 50 default queries

The `unit ±` column shows the [expected field](../../../test/queries.test.ts#L229). For each of
49 names the [common loop](../../../test/queries.test.ts#L280) runs `parse` + `execute`, checks
the fields and rejects an extra key. [devices](../../../test/devices.test.ts#L21) separately
tests `listDevices` with a mock `fetch`, including rejection of malformed responses. The SDK
also checks the `devices` array type and `INVALID_PARAMS`.

|Name|stdio|SDK|Web|Q|live|OC|HA|unit ±|
|---|---|---|---|---|---|---|---|---|
|`list_devices`|C|C|—|C|—|S|S|devices:21,56|
|`get_last_sync`|C|C|—|C|—|S|S|seq=1, receivedAt=123|
|`list_tasks`|C|C|cmp|C|iso|S|S|id=t|
|`get_task`|V|V|rt multi|V|iso|V|V|title=Synthetic|
|`list_link_attachments`|V|V|x|C|x|S|S|total=0|
|`list_issue_providers`|C|C|—|C|—|S|S|total=0|
|`list_plugins`|C|C|—|C|—|S|S|total=0|
|`get_plugin_storage_stats`|C|C|—|C|—|S|S|entries=0, plugins=0|
|`list_reminders`|V|V|x|C|x|S|S|total=0|
|`list_legacy_reminders`|C|C|—|C|—|S|S|total=0|
|`search_tasks`|C|C|—|V|init|S|S|total=1|
|`get_today`|V|V|ext plan|C|plan|S|S|total=1|
|`get_inbox`|V|V|ext plan|C|plan|S|S|id=t|
|`get_overdue`|C|C|—|C|—|S|S|total=0|
|`get_upcoming`|C|C|—|C|—|S|S|id=b|
|`get_planner`|V|V|ext plan x|C|plan|V−|V−|total=1|
|`list_projects`|C|C|cmp|C|groups|S|S|total=1|
|`list_menu`|V|V|ext fold|C|fold col? ws? menu? back?|S|S|total=0|
|`list_boards`|V|V|ws|C|iso ws|S|S|total=0|
|`list_sections`|V|V|ws cal|C|iso ws cal|S|S|total=0|
|`get_project`|V|V|ext back|C|back|S|S|main=1, backlog=1|
|`get_project_tasks`|V|V|ext back ws multi|C|back ws|S|S|id=t|
|`get_project_backlog`|V|V|0 ext back multi|C|col back|S|S|id=b|
|`list_tags`|C|C|cmp|C|groups|S|S|total=1|
|`get_tag`|C|C|—|C|—|S|S|title=Tag|
|`get_tasks_by_tag`|C|C|multi|C|—|S|S|total=1|
|`list_notes`|V|V|0 ext x|C|iso N edit x|V|V|total=1|
|`get_note`|V|V|0 x|C?|N col x|V−|V−|content=Note|
|`search_notes`|C|C|—|C|—|S|S|total=1|
|`list_recurring_tasks`|C|C|—|C|iso|S|S|total=1|
|`get_recurrence`|V|V|0 cal|C?|dom cal|S|S|repeatEvery=1|
|`list_habits`|V|V|0 hab x|C|iso hab|S|S|total=1|
|`get_habit`|V|V|0 hab x|C|hab|S|S|title=Habit|
|`get_habit_history`|V|V|0 hab x|C|hab|S|S|value=3|
|`get_habit_streak`|C|C|—|C|—|S|S|streak=0|
|`list_archived_tasks`|C|C|—|C|iso|S|S|total=1|
|`get_archived_task`|V|V|0 tree ws|C?|dom tree|S|S|title=Old|
|`search_archive`|C|C|—|C|—|S|S|total=1|
|`get_time_spent`|C|C|—|C|—|S|S|ms=1250|
|`get_worklog`|C|C|multi|C|—|S|S|total=3|
|`get_work_sessions`|V|V|sess ws|C|ws|S|S|total=0|
|`get_daily_stats`|C|C|—|C|—|S|S|ms=3750|
|`get_metric`|V|V|met ws|C|met|S|S|metric=null|
|`get_task_settings`|V|V|x|C|—|S|S|start of day 00:00, Markdown enabled|
|`get_project_stats`|C|C|—|C|—|S|S|ms=3750|
|`get_tag_stats`|V|V|0 tree ws|C?|dom tree|S|S|ms=2500|
|`sync_status`|V|V|all|C|web iso groups|V|V|tasks=2|
|`sync_pull`|C|C|ext plan back x sess|C|iso plan back fold met|S|S|seq=1|
|`validate_state`|C|C|multi|V|init|S|S|valid=true|
|`get_schema_version`|C|C|—|C|—|S|S|schemaVersion=4|

## 112 additional tools

None of these tools is called in Q or standalone `--web`. A `—` in a unit column does not
exclude the common read-only denial check. References to `recovery` cover recovery and failure
tests, including partial execution. A `partial` result does not count as a successful batch.

|Name|stdio|SDK|Web|live|OC|HA|unit +|unit −|
|---|---|---|---|---|---|---|---|---|
|`create_task`|V|V|rt multi|T R dom col edit flow timer plan back ws tree cal x|S|S|archive:263|recovery:364|
|`update_task`|V|V|0 ws tree cal multi|T col ws tree cal|S|S|hierarchy:110|hierarchy:113|
|`complete_task`|V|V|0 tree ws sess|T dom tree|S|S|archive:272|hierarchy:118|
|`reopen_task`|C|C|0|T|S|S|—|—|
|`schedule_task`|C|C|0 ext|T col edit|S|S|archive:292|—|
|`unschedule_task`|E|E|0 ext cal plan x|T dom col edit plan cal|S|S|archive:298|—|
|`add_time_spent`|V|V|0 ext tree ws multi|T dom edit tree|S|S|archive:271|—|
|`delete_task`|E|E|rt|T R dom col edit flow timer plan back ws tree cal x|S|S|hierarchy:149|hierarchy:131|
|`create_note`|V|V|0 ext x|N col edit x|V|V|ordering:23|—|
|`update_note`|V|V|0 x|N x|V−|V−|ordering:26|ordering:27|
|`delete_note`|V|C|0 ext x|N col edit x|V|V|ordering:34|ordering:28|
|`create_menu_folder`|V|V|ext fold|fold|S|S|menu:18|menu:21|
|`move_menu_item`|V|V|ext fold|fold|S|S|menu:24|menu:22|
|`rename_menu_folder`|V|V|ext fold|fold|S|S|menu:25|—|
|`delete_menu_folder`|V|V|ext fold|fold|S|S|menu:38|menu:31|
|`add_link_attachment`|V|V|x|x|S|S|attachments:288|d attachments:183|
|`update_link_attachment`|V|V|x|x|S|S|attachments:288|d attachments:184|
|`remove_link_attachment`|V|V|x|x|S|S|attachments:288|d attachments:74|
|`clear_deadline_reminder`|V|V|x|x|S|S|integrations:227|integrations:233|
|`update_task_settings`|V|V|x|—|S|S|settings:11|settings:16|
|`create_metric`|V|V|met ws|met|S|S|metrics:195|d metrics:115|
|`update_metric`|V|V|met ws|met|S|S|metrics:195|d metrics:116|
|`log_focus_session`|V|V|met ws|met|S|S|metrics:195|d metrics:118|
|`delete_metric`|V|V|met ws|met|S|S|metrics:195|d metrics:63|
|`create_board`|V|V|ws|ws|S|S|d boards:101|d boards:143|
|`rename_board`|V|V|ws|ws|S|S|d boards:122|d boards:145|
|`rename_board_panel`|V|V|ws|ws|S|S|d boards:169|d boards:208|
|`reorder_boards`|V|V|ws|ws?|S|S|d boards:234|d boards:246|
|`delete_board`|V|V|ws|ws|S|S|d boards:132|d boards:146|
|`create_section`|V|V|ws cal|ws cal|S|S|d sections:53|d sections:273|
|`update_section`|V|V|ws|ws|S|S|d sections:66|d sections:276|
|`reorder_sections`|V|V|ws|ws|S|S|d sections:94|d sections:120|
|`add_task_to_section`|V|V|ws cal|ws cal|S|S|d sections:126|d sections:236|
|`remove_task_from_section`|V|V|ws cal|ws cal|S|S|d sections:164|d sections:241|
|`delete_section`|V|V|ws cal|ws cal|S|S|d sections:81|d sections:80|
|`generate_occurrence`|V|V|0 cal|dom cal|S|S|d recurrence:65|d recurrence:80|
|`reorder_projects`|C|C|ext|menu|S|S|d ordering:81|d ordering:89|
|`reorder_tags`|C|C|ext|menu|S|S|d tags:18|d tags:78|
|`skip_occurrence`|V|V|0|dom|S|S|d recurrence:207|d recurrence:208|
|`reorder_tasks`|V|V|ext plan|plan|S|S|d ordering:46|d ordering:42|
|`reorder_backlog`|V|V|ext back|back|S|S|d backlog:72|d backlog:292|
|`move_all_from_backlog`|V|V|ext back|back|S|S|d backlog:151|d backlog:267|
|`reorder_today`|V|V|ext plan|plan|S|S|d today:130|d today:144|
|`rebase_prepared_task`|V|V|ext ·|flow ·|S|S|recovery:369|recovery:396|
|`cancel_prepared_task`|V|V|ext ·|flow ·|S|S|recovery:277|recovery:397|
|`plan_for_day`|V|V|ext plan x|plan|S|S|d planning:27|d planning:30|
|`reorder_planner`|V|V|ext plan|plan|S|S|d planning:36|d planning:35|
|`transfer_planner_task`|V|V|ext plan x|plan|S|S|d planner-transfer:40|d planner-transfer:54|
|`move_to_backlog`|V|V|0 ext back|col back|S|S|backlog:178|d planning:49|
|`remove_from_backlog`|C|C|0|col|S|S|d planning:50|—|
|`start_timer`|V|V|ext ·|timer ·|S|S|recovery:360|—|
|`get_active_timer`|V|V|ext ·|timer ·|S|S|recovery:392|—|
|`stop_timer`|V|V|ext|timer|S|S|recovery:372|recovery:403|
|`cancel_timer`|V|V|ext ·|timer ·|S|S|recovery:404|—|
|`create_subtask`|V|V|ext tree ws|edit tree|S|S|hierarchy:108|d hierarchy:44|
|`move_subtask`|V|V|ext|edit|S|S|hierarchy:120|hierarchy:119|
|`convert_to_subtask`|V|V|ext|edit|S|S|d hierarchy:66|d hierarchy:84|
|`convert_to_main_task`|V|V|ext|edit|S|S|d hierarchy:71|d hierarchy:85|
|`pin_note`|C|C|ext|edit|S|S|d ordering:135|d ordering:139|
|`unpin_note`|C|C|ext x|edit x|S|S|ordering:33|ordering:25|
|`reorder_notes`|V|V|ext|edit|S|S|d ordering:115|d ordering:124|
|`set_reminder`|C|C|ext|edit|S|S|d planning:70|d planning:57|
|`remove_reminder`|C|C|ext|edit|S|S|d planning:74|d planning:69|
|`remove_time_spent`|E|E|ext|edit|S|S|d worklog:26|d worklog:80|
|`update_worklog`|E|E|ext|edit|S|S|d worklog:27|d worklog:82|
|`update_work_session`|V|V|ws sess|ws|S|S|sessions:16|sessions:38|
|`round_time_spent`|V|V|ext|edit|S|S|d worklog:48|d worklog:85|
|`prepare_task`|V|V|ext ·|flow ·|S|S|recovery:266|—|
|`batch_create_tasks`|V|V|ext|flow|S|S|—|recovery:117 (partial)|
|`batch_update_tasks`|V|V|ext|flow|S|S|—|—|
|`batch_complete_tasks`|V|V|ext|flow|S|S|—|—|
|`batch_delete_tasks`|E|E|ext|flow|S|S|—|recovery:538|
|`duplicate_task`|V|V|ext|flow|S|S|—|—|
|`get_pending_operations`|V|V|ext ·|flow ·|S|S|recovery:274|—|
|`get_sync_conflicts`|V|V|ext ·|flow ·|S|S|—|—|
|`sync_now`|V|V|ext|flow|S|S|—|recovery:550|
|`sync_push`|V|V|ext|flow|S|S|recovery:212|recovery:207|
|`create_project`|V|V|0 ext back ws|col edit? menu back ws|S|S|sessions:10|d projects:98|
|`update_project`|V|V|0 ext back|col back|S|S|d projects:35|d projects:100|
|`set_project_hidden`|V|V|ext back|back|S|S|d projects:36|d projects:41|
|`set_subtask_visibility`|V|V|ext|edit|S|S|hierarchy:56|hierarchy:52|
|`archive_project`|C|C|0|col|S|S|d projects:49|d projects:55|
|`unarchive_project`|C|C|0|col|S|S|d projects:57|d projects:60|
|`complete_project`|C|C|0|col|S|S|d projects:58|d projects:61|
|`reopen_project`|C|C|0|col|S|S|d projects:62|d projects:56|
|`delete_project`|E|E|0 ext back ws|col edit? menu back ws|S|S|sessions:36|sessions:34|
|`move_task`|V|V|0 ws|col ws|S|S|hierarchy:121|—|
|`move_note`|V|V|0 x|col x|S|S|ordering:30|—|
|`set_deadline`|V|V|0 ws x|col ws x|S|S|sessions:51|sessions:49|
|`remove_deadline`|V|V|0 ws cal x|col ws cal x|S|S|sessions:54|—|
|`reschedule_task`|V|V|0|col|S|S|—|—|
|`create_habit`|V|V|0 hab x|hab|S|S|habits:135|d habits:69|
|`add_habit_time`|V|V|0 hab x|hab|S|S|habits:237|habits:238|
|`update_habit`|V|V|0 hab x|hab|S|S|habits:333|habits:240|
|`increment_habit`|V|V|0 hab x|hab|S|S|habits:333|d habits:76|
|`decrement_habit`|V|V|0 hab|hab|S|S|d habits:49|d habits:77|
|`set_habit_value`|E|E|0 hab|hab|S|S|d habits:44|d habits:74|
|`delete_habit`|V|V|0 hab x|hab|S|S|habits:333|d habits:73|
|`create_tag`|E|E|0 ext fold ws tree multi|dom menu fold tree|S|S|hierarchy:116|d tags:75|
|`update_tag`|C|C|0|dom|S|S|d tags:16|d tags:76|
|`add_tag_to_task`|V|V|0 tree ws multi|dom tree|S|S|hierarchy:117|d tags:48|
|`remove_tag_from_task`|V|V|0 tree ws|dom tree|S|S|hierarchy:126|d tags:53|
|`delete_tag`|E|E|0 ext fold ws tree|dom menu fold tree|S|S|d tags:26|d tags:49|
|`archive_task`|V|V|0 tree ws sess|dom tree|S|S|archive:153|archive:151|
|`restore_task`|V|V|0 tree ws sess|dom tree|S|S|archive:278|d archive:468|
|`plan_for_today`|V|V|0 ext plan cal|dom plan cal|S|S|—|—|
|`create_recurrence`|V|V|0 cal|dom cal|S|S|recurrence:60|recurrence:58|
|`update_recurrence`|V|V|0|dom|S|S|d recurrence:240|d recurrence:251|
|`resume_recurrence`|E|E|0 cal|dom cal|S|S|d recurrence:243|d recurrence:294|
|`pause_recurrence`|C|C|0 cal|dom cal|S|S|d recurrence:252|d recurrence:292|
|`delete_recurrence`|E|E|0 cal|dom cal|S|S|d recurrence:269|d recurrence:291|
|`remove_from_today`|V|V|0 ext plan cal|dom plan cal|S|S|—|—|

## Gaps and limits of the evidence

- **Compose:** 26 of 50 queries only have `C` in both transports. For additional tools, 26 in
  stdio and 27 in SDK have `C` or `E`. For instance, `reorder_projects` and `reorder_tags`
  check tree IDs while Web compares order separately. After `update_worklog` and
  `remove_time_spent`, only the final `round_time_spent` result is read. For `delete_note`,
  restoration of the original list is checked in N via stdio, not the SDK receipt cycle.
- **Local Web:** Even with all profiles, no positive call is made for 19 requests:
  `list_devices`, `get_last_sync`, `list_issue_providers`, `list_plugins`,
  `get_plugin_storage_stats`, `list_legacy_reminders`, `search_tasks`, `get_overdue`,
  `get_upcoming`, `get_tag`, `search_notes`, `list_recurring_tasks`, `get_habit_streak`,
  `list_archived_tasks`, `search_archive`, `get_time_spent`, `get_daily_stats`,
  `get_project_stats`, `get_schema_version`. Only `0` and `ext` leave behind an additional 21
  names: links, `clear_deadline_reminder`, `update_task_settings`, metrics, boards, sections,
  and `update_work_session` (lines `x`, `met`, `ws`, `cal`, `sess` without `0` and `ext`).
- **Cloud:** no `update_task_settings`; `reorder_boards` requires an empty board collection.
  `reopen_task` has T but no domain cycle with an SP observer. Eight local tools marked `·`
  are checked via MCP. Both external clients only checked discovery and schemas for the other
  154 tools.
- **No positive unit branch even with domain functions and HTTP test harness (11):**
  `reopen_task`, `reschedule_task`, `plan_for_today`, `remove_from_today`,
  `batch_create_tasks`, `batch_update_tasks`, `batch_complete_tasks`, `batch_delete_tasks`,
  `duplicate_task`, `get_sync_conflicts`, `sync_now`. Among these, `batch_create_tasks`,
  `batch_delete_tasks`, and `sync_now` have partial results or rejections. For
  `generate_occurrence`, the `occurrence` function has been verified, but not the entire
  `runFlow`.
- **There is a unit +, no separate unit − (14):** `schedule_task`, `unschedule_task`,
  `add_time_spent`, `create_note`, `rename_menu_folder`, `remove_from_backlog`, `start_timer`,
  `get_active_timer`, `cancel_timer`, `prepare_task`, `get_pending_operations`, `move_task`,
  `move_note`, `remove_deadline`. Together with eight names lacking both branches, this totals
  22 skips according to the table criterion.

### Recheck registry membership without building

From the root of the repository, Node ≥24. Verification checks exact names and order of
examples, not scenario execution. To verify a profile, traverse from the branch in the pointer
to `callTool`, including `read`, `write`, `task`, `remove`, arrays of names, and the reverse
callback `verify`.

```sh
NODE_TLS_REJECT_UNAUTHORIZED=1 node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { examples, writeExamples, extendedExamples } from './test/examples.ts';
const read = file => readFileSync(file, 'utf8');
const registry = ['queries', 'commands', 'flows'].flatMap(key => {
  const body = read(`src/${key}.ts`).split(`export const ${key} = {`)[1].split('\n};')[0];
  return [...body.matchAll(/^  (\w+):/gm)].map(m => m[1]);
});
assert.match(read('src/server.ts'), /\.\.\.diagnostics/);
registry.push('list_devices','get_server_status','list_restore_points');
const names = [examples, writeExamples, extendedExamples].flatMap(Object.keys);
const doc = read('docs/en/research/tool-evidence.md');
const rows = [...doc.matchAll(/^\|`(\w+)`\|/gm)].map(m => m[1]);
assert.equal(new Set(rows).size, 162);
assert.deepEqual(rows, names.filter(n=>!['get_server_status','list_restore_points'].includes(n)));
assert.deepEqual(names.toSorted(), registry.toSorted());
JS
```
