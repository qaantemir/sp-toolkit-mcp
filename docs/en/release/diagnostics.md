# Diagnostics

[Русский](../../ru/release/diagnostics.md) · [Documentation](../README.md)

Set `SP_SYNC_DIAGNOSTICS=true` to log sync summaries to stderr. Check `ready`
before interpreting `checkpoint`: `restored` means the cached base was accepted,
not that the entire sync succeeded. For `PAGE_LIMIT`, `limit` distinguishes
`pages` from `deadline`. See [recovery](../architecture.md).

With no arguments the server starts on stdio. Commands print one JSON object to stdout,
including diagnostic errors. Node warnings and invalid argument messages go to stderr.
`--version` and `--help` print plain text. Exit codes: 0 = check completed, 1 = stdio failed
to start, 2 = invalid command or configuration, 3 = diagnostic failure or conflict.

|Command|What it checks|
|---|---|
|`config check`|Settings, profile and mode, offline|
|`compatibility`|Declared compatibility baseline, without contacting the server|
|`queue status`|Local queue head and timer (active/idle), disabled in read-only mode. Use `doctor` to [compare against the journal](upgrade.md).|
|`sync status`, `doctor`, `diagnostics export`|The same short report: journal read, E2EE, replay and queue reconciliation|

## Local DELTA probe (source checkout only)

With dependencies installed, build from the repository root. The second command
reads the journal using the existing `SP_SYNC_TOKEN` and `SP_ENCRYPTION_PASSWORD`.
Use your own trusted HTTPS base URL instead if self-hosting.

```bash
node scripts/build-delta.mjs
NODE_TLS_REJECT_UNAUTHORIZED=1 SP_SYNC_URL=https://sync.super-productivity.com node dist/delta-probe.mjs
```

The probe forces read-only mode and does not open the queue. It is not part of
the npm package. `OK` means replay completed. On `DELTA` (exit 3), `migration`
means an older operation failed conversion, `apply` means a replay check failed.
`site` is a source location in this checkout, not a journal position.
`constraint` identifies a guard without a detailed schema error. Unknown names
and dynamic path elements are masked. For global settings, `section` is a
known section name, `UNKNOWN` or `MISSING`, never a setting value.
Share only the JSON, never the journal,
credentials or terminal logs. Do not skip the failed operation.

`1.0.0` rejects `section: "sync"` at `sectionKey`. This checkout replays
recognized sync patches through the pinned reducer, preserving device-local
settings. Unknown fields and provider forms still block replay. A successful
probe checks the local build, not the version installed by `npx`.

## Queue and error handling

`sp-toolkit-mcp diagnostics export > report.json` does not send operations. In write mode
opening the queue can create a local database. A slot check does not replace a full SQLite
integrity check. `observed` means the journal contains the ID, not that the business outcome
was confirmed. On `conflict`, stop writing and compare changes with SP. Do not clear the
queue.

For `CONFIG` check the profile and directory permissions. For `AUTH` check the URL and token
permissions. For `DECRYPT` check the password and account. `SCHEMA` and `UNSUPPORTED` require
checking the SP version. On `OUTBOX`, stop all MCP processes, preserve the entire state
directory and check ownership, modes 0700/0600, available disk space, token and database
version. Do not edit `user_version` by hand. For `NETWORK` check DNS, TLS and server
availability. Never disable TLS.
