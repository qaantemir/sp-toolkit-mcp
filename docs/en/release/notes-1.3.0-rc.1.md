# SP Toolkit MCP 1.3.0-rc.1

[Русский](../../ru/release/notes-1.3.0-rc.1.md) · [Documentation](../README.md)

Local release candidate for Super Productivity 20.4.0. Stable npm installations remain on 1.2.0.

- Copy trees across projects with optional tags. Nest leaves with tags and estimates.
- Edit fields, move tasks, change tags, plan dates and complete or reopen trees.
- Preview up to 20 completed roots for `archive_task`. Review all affected IDs and session days before approval.

Non-destructive batches allow 20 writes, not necessarily 20 trees. Save a fresh
`batchId` UUID before execution (required for copies). To resume, reuse it with
unchanged items and current `expectedSeq` on the same device. There is no rollback.

[Examples and limits](../features.md) · [Upgrade](upgrade.md) · [Verification history](../implementation-progress.md)
