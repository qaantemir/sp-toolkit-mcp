# Roadmap

[Русский](../ru/roadmap.md) · [Documentation](README.md)

## Baseline — 1.2.0, released

The goal is to let people manage Super Productivity (SP) data through MCP and
continue in the official app without losing relationships, time history or
changes from other devices.

- [1.1.0](release/notes-1.1.0.md) speeds up replay and adds an optional
  encrypted cache and resumable initial replay in `read-only` mode.
  [Measurements and limits](release/replay-profile.md).
- Reference: SP 20.4.0, schema 4. The full profile exposes 52 read-only tools,
  142 in ordinary `read-write` mode and 164 with destructive access.
  Extra permissions do not remove individual command restrictions.
- The [feature matrix](features.md) describes supported scenarios and gaps.
  The [verification history](implementation-progress.md) records past runs.

## 1.2.0: projects with tasks

**Status: [implemented](release/notes-1.2.0.md).** In 1.1.0, `archive_project`, `unarchive_project`,
`complete_project` and `reopen_project` require an empty, isolated project.
[Version 1.2](features.md) extends all four commands to populated projects.
`set_project_hidden` hides the project from the menu without archiving it.

1. Check how archive, restore, complete and reopen affect related data in the
   pinned SP version. Document the allowed starting states and expected SP Web
   outcome for each command.
2. Support replay of these SP actions first. Then enable writes for verified
   cases, starting with archive → restore. Deleting a non-empty project needs
   a separate decision because of the risk of data loss.
3. Check open and completed tasks, subtasks, backlog, sections, notes, tags,
   recurrences, reminders, time history and references from both archives.
   Test concurrent task creation and a disconnect after submission separately.

**Acceptance:** exercise each supported pair of transitions in both directions
(SP Web → MCP and MCP → SP Web). Compare project status, task membership and
order, relationships and time totals after full replay and cached restart.
Reject unsupported cases before submission. If acknowledgement is lost,
reconcile the original operation without resubmitting under a new ID.

## Next proposal — 1.3.0: task trees and bulk operations

Versions after 1.2.0 are planning targets without committed dates. Failures
that block replay or threaten data take precedence regardless of version.

|Version · priority · status|Scope and dependencies|Acceptance|
|---|---|---|
|1.3.0 · high · proposed|Task trees, copying with children, bulk moves and tagging. Reuse relationship checks from 1.2.|SP Web confirms order and relationships. Partial failures identify applied items; retries do not duplicate them.|
|1.4.0 · high · proposed|Expand the [action catalog](research/operation-catalog.md), starting with unsupported transfers to Today. Implement replay for 1.2–1.3 before enabling corresponding writes.|For each added action, replay the SP journal from scratch and from cache and compare with Web. Unknown transitions still stop replay.|
|1.5.0 · medium · proposed|Custom board columns and filters, sections, project and tag styling. Verify custom board formats.|Edits survive reopening in Web with order, filters and unrelated settings intact.|
|1.6.0 · medium · proposed|Rule editing, occurrence forecasts and bulk planning. Establish SP calendar semantics first.|Compare dates at month boundaries, in leap years and across time zone or DST changes. Forecasting creates no tasks.|
|1.7.0 · medium · proposed|Expand time and productivity reporting using available journal and archive data.|Period totals match source entries without double-counting parents and children.|
|1.8.0 · low · research|Attachments and external trackers: determine what SuperSync exposes and what requires separate access.|Document access boundaries for each data type. Verify file isolation and credential protection before implementation.|
|1.9.0 · low · research|Expand editable settings. Separate synchronized fields from local device preferences.|Verify each allowed field in both directions without overwriting local preferences or exposing secrets.|

## Release requirements and open questions

- SuperSync remains authoritative. Run a [compatibility review](upstream-compatibility.md)
  before changing the SP pin. A cache never replaces journal verification.
  Controlling the app's local timer and Pomodoro requires separate client research.
- The server does not guarantee conditional writes on `expectedSeq`. For
  multi-entity changes, test races and check exclusive-writer requirements
  against the [architecture decisions](architecture.md). Do not promise atomic batches.
- Write changes require [tests](testing.md) with coverage, both Web profiles,
  affected scenarios and installed-package checks. Cloud checks for global
  settings and board ordering remain open and require separate authorization.
- At release, update status here and in the Russian version with results and
  known limitations. See the [release process](release/process.md),
  [publication checks](release/public-release-readiness.md) and
  [deferred options](release/options.md).
