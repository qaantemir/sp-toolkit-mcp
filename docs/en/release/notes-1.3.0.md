# SP Toolkit MCP 1.3.0

[Русский](../../ru/release/notes-1.3.0.md) · [Documentation](../README.md)

Run `npx --yes --ignore-scripts sp-toolkit-mcp@1.3.0 --version` to check the CLI.
Keep your existing client ID, credentials and state directory when upgrading.

- Copy task trees across projects with optional tags. Nest leaves with tags and estimates.
- Edit fields, move tasks, change tags, plan dates and complete or reopen trees.
- Archive up to 20 completed roots in one operation. Preview all affected IDs and session days before approval.

Non-destructive batches allow 20 writes. Save a fresh `batchId` UUID before
execution (required for copies). After interruption, reuse it on the same
device with unchanged items and the current `expectedSeq`. A completed batch
returns its saved results. A different UUID starts new work. There is no rollback.
