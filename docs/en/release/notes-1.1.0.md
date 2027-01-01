# SP Toolkit MCP 1.1.0

[Русский](../../ru/release/notes-1.1.0.md) · [Documentation](../README.md)

Faster encrypted replay with native Node Argon2id when available, unchanged
E2EE parameters and a bounded in-memory key cache. Existing stdio tools,
permissions and default read-only mode are unchanged.

For faster restarts set `SP_CHECKPOINT_DIR` to a dedicated absolute local
directory owned by the process user with mode 0700. The optional encrypted
cache requires online verification. Initial read-only recovery can resume
from validated pages within the original 180 seconds, including downtime.
Pending writes and forced rebuilds require complete replay. Set
`SP_SYNC_DIAGNOSTICS=true` for aggregate diagnostics on stderr.

Files over 16 MiB are not restored. Stop all clients before clearing the
dedicated cache. Never remove the outbox. No server migration is needed.
