# 1.3.0

[Release notes](docs/en/release/notes-1.3.0.md)

- Copy trees, edit, move, tag, plan, complete and reopen tasks in batches.
- Resume non-destructive batches by `batchId` with per-step receipts. See [upgrade guidance](docs/en/release/upgrade.md).
- Archive up to 20 completed roots under one confirmation plan.

# 1.2.0

[Release notes](docs/en/release/notes-1.2.0.md)

- Archive and restore populated projects without changing their tasks.
- Complete projects after resolving unfinished work and reopen them independently of task status.

# 1.1.0

[Release notes](docs/en/release/notes-1.1.0.md)

- Use native Argon2id when available, with unchanged parameters and a bounded
  256-entry decrypt cache. [Measurements](docs/en/release/replay-profile.md).
- Add optional [encrypted restart and read-only bootstrap recovery](docs/en/architecture.md)
  and opt-in stderr diagnostics. The MCP schemas remain unchanged.

# 1.0.1

Replay supported remote sync settings without overwriting device-local preferences.
See [release notes](docs/en/release/notes-1.0.1.md).

# 1.0.0

[Русский](CHANGELOG.ru.md) · [Documentation](docs/en/README.md)

- First GitHub distribution: compiled stdio server, 164 tools, read-only by
  default, opt-in writes, encrypted recovery queue and profiles.
- Added MIT licensing, bundled third-party notices, English and Russian documentation, client
  examples, checksums and a CycloneDX inventory. The executable files match the local 1.0.0
  build. The archive digest changed.
- The private cloud test harness now requires two explicit persistent writer
  IDs for writes. See [live testing](docs/en/live.md).

[Release notes](docs/en/release/notes-1.0.0.md) · [Public readiness](docs/en/release/public-release-readiness.md)

## 1.0.0 — local build

Only the version and README changed from the RC. The 164 tools, profiles and queue formats
are unchanged. [Results and limitations](docs/en/release/local-1.0.0.md).

# 1.0.0-rc.1 — local candidate

- The server records the connection configuration upon creation: subsequent changes to the
  environment object do not switch the diagnostic account.
- Four API snapshots and 164 tools have been recorded. The preview instruction for
  `delete_project` has been clarified. The SQLite schema and protocol remained unchanged.
- Technical security and quality of agent responses are verified separately.

# 1.0.0-beta.1 — local build

- Profile descriptions differentiate attachments and text editing, report lack of recurrence
  and time tracking. Without `SP_EXCLUSIVE_WRITER`, seven cascade tools explicitly indicate
  preview mode.

- The descriptions of `search_tasks` and `list_projects` now say when a profile excludes
  standalone notes or the task archive. In profiles without notes, `get_task` explains its
  `notes` field. Permissions are unchanged.

- The only addition to `minimal` was `list_projects`, for resolving project names to IDs. This
  query also works in read-only mode. Project write access and `custom` did not change.

- Description of `search_tasks` takes into account habit availability in the current profile
  and recommends clarifying the project when task names match.

- In MCP descriptions, it is clarified that `move_task` moves a task between projects, while
  `create_project` does not create a board. For the backlog and boards, the corresponding
  operations are `move_to_backlog` and `create_board`.

- Fixed `CLOCK` during concurrent menu tree writing and project name or visibility changes in
  both directions. Project creation omission and conflicting renamings still block replay.

- New recurrence rules specify flags for all seven days of the week so Super Productivity does
  not fill them in during a cold import.

- Protection against timer restart after recovery from a stale queue snapshot. Online
  diagnostics distinguish `observed` and `detached`.

- Incompatible change: seven cascade operations require `confirmationId` from `dryRun`.

- Profiles and access rights verification have been added during queue recovery.
- Diagnostic commands have been added. Unknown arguments are now denied.
- Version check of SQLite, query queue limit, and total replay volume.
- Processing recovery of TODAY order in SP 20.4.0.
- The live script stops running when TLS verification is disabled.
- [Update and recovery](docs/en/release/upgrade.md).

# 0.1.0-alpha.3 · local build

* `delete_menu_folder` and `delete_recurrence` require X on delivery and retry. Preview of the
  rule lists active and archived instances.
* Old rules use the upstream cursor from `lastTaskCreation`; monthly bindings are available.

* `complete_task` for pending leaf tasks: date transfer or calendar save, author confirmation
  upon recovery. Two writes are not atomic.
* Hid LINKs with join and redeem path segments. Restored the original E2E-01–40. NO-GO under
  the original requirement: the server cannot guarantee a fixed set of cascade targets.

* Expanded Planner, tags and menu sections and boards, metrics, Today notes, links, task
  settings, habits, and calendar rules with child template recurrence rules.
* Deletion of the tree announces all identifiers; daily balance updates no longer appear as
  time additions. When moving historical sessions to archive, a precise list of days and
  separate authorization are required.
* Added explicit cancellation of pending creation, recovery after causal REPAIR, independent
  edit retries by ID, protection against clock overflow and intention loss during server time
  errors.
* 52 requests, 142 tools in read-write, 164 with separate permission. Now it is mandatory for
  `decrement_habit` and for any `archive_task`. For deletion of tasks, projects, and tags, and
  for archiving tasks after preview, `SP_EXCLUSIVE_WRITER=true` is required. This is an
  operator assertion, not an API lock.
* Incoming LWW patch/replace operations for existing entries of six types, original IDs, and
  relationships are verified. `APPLIED_OUTBOX` distinguishes successful delivery from local
  cleanup failure. Link issuance and external ID rules are tightened.
* Clean installation: 12 composition checks and 4 OpenCode and Hermes checks. [Verdicts for
  two profiles and limitations](docs/en/readiness-report.md).

# 0.1.0-alpha.2 · local verification

* 38 default tools and another 77 in read-write. Added order of open tasks, flat project and
  tag menus, exceptions for daily recurrences.
* Recovery verifies the business state at the step of the original operation, even if the
  journal has advanced. Cold read is verified on the local REPAIR.
* Migration of snapshots 1–3 into memory, verification of incoming daily instances, transfer
  between archives on SP events, protection of active timer task.

* Encrypted SQLite queue and timer, original request replay, and task creation move for
  entries not yet delivered. Preview and partial result packages.
* Hierarchy, projects, backlog, tags, notes, archive, scheduler, reminders, recurrence rules,
  counters and time adjustments. Reducing time uses `Remove time spent`: `syncTimeSpent` with
  negative duration is rejected by SP.
* Checked [clients](docs/en/clients.md) and [cloud exchange](docs/en/cloud-browser.md). Tool
  boundaries — in [matrix](docs/en/tool-matrix.md). Status: NO-GO.

# 0.1.0-alpha.1 · Release notes for local testing

* Added 11 read-write commands, separate deletion rights, and expectedSeq check. The path MCP
  → local SuperSync → SP has been verified. In the cloud, cycle loops for tasks and notes have
  been checked.

* Added daily delta time replay and recurrence rule binding. Verified second writer on
  loopback, including request retry and ID verification.

* First stdio MCP: 36 requests, strict parameters, structured errors and limits.
* Snapshot no longer loses fields necessary for applying verified actions. Node-host uses
  upstream NgRx, including task creation and scheduling.
* Lab, check all tools via SDK, comparison with web client, check tgz installation, local
  measurements, and separate cloud marker verification.
* Constraints: one ordered stream from seq=1, not all actions, OpenCode connection not
  confirmed. Do not publish.

# 0.0.1-poc.0 · local build

First experiment: GET ops, E2EE, narrow snapshot projection and one UI transition, HTTP test,
NgRx oracle, Docker Compose lab. Not published.
