# Diagnostics · 1.0.0

[Русский](../../ru/release/diagnostics.md) · [Documentation](../README.md)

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
