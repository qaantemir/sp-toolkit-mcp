# SP Toolkit MCP 1.1.0-rc.1

[Русский](../../ru/release/notes-1.1.0-rc.1.md) · [Documentation](../README.md)

Local release candidate, not published. Native Node Argon2id when available,
unchanged E2EE parameters and a 256-entry in-memory decrypt cache. No changes
to the MCP tool contract or write permissions.

To opt in, create a dedicated local directory with mode 0700 and set
`SP_CHECKPOINT_DIR` to its absolute path. Leave unset to replay without disk
cache. `SP_SYNC_DIAGNOSTICS=true` enables aggregate stderr diagnostics.
Restart requires online root and tip verification. Read-only initial recovery
can resume from validated pages within the original 180 seconds, including
downtime. Pending writes and explicit rebuilds bypass restoration but retain
the file generation check before saving a new checkpoint.

Stop all clients before removing the dedicated cache. Do not remove the outbox.
Files over 16 MiB cannot be restored. The cache assumes a trusted local system
and the pinned server's append and retention behavior. Cold-start performance,
host deadlines and persistent storage vary by deployment. No cloud SLA.
