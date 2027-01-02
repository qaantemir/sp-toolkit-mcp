# SP Toolkit MCP 1.2.0

[Русский](../../ru/release/notes-1.2.0.md) · [Documentation](../README.md)

Use `archive_project` to set aside a project with open tasks and `unarchive_project`
to restore it. Tasks stay in their lists. Neither command moves tasks to the task
archive, completes them or disables reminders or recurring rules.

`complete_project` also archives the project. Resolve unfinished tasks, subtasks
and backlog items first. `reopen_project` restores the project without reopening
its tasks. These four commands require `read-write`, a current `expectedSeq` and
a project other than Inbox. Deleting a populated project remains unsupported.

Another device can add a task after validation. If the result is `APPLIED_REFRESH`,
refresh the project and its main and backlog lists. Do not repeat the confirmed
write. A completed project can contain a newly added open task. The concurrency
check covers an adjacent status change and ordinary task creation in the same
project, not arbitrary concurrent edits.

The first sync after upgrading from 1.1 rebuilds the optional encrypted cache.
Keep the existing client ID and outbox. No server migration is required.
