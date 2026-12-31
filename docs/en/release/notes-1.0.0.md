# sp-toolkit-mcp 1.0.0

[Русский](../../ru/release/notes-1.0.0.md) · [Documentation](../README.md)

When switching from `supersync-mcp` to `sp-toolkit-mcp`, stop the old process. An existing `~/.local/state/supersync-mcp` is reused in place, including the queue and timer. New installs use `~/.local/state/sp-toolkit-mcp`. If both exist, set `SP_STATE_DIR` explicitly. Set it to the actual path before backup.

First GitHub release of the independent stdio MCP server for
Super Productivity. It talks directly to SuperSync, decrypts the journal
locally and starts read-only. No desktop app, browser or additional server
is needed at runtime.

164 tools cover tasks and subtasks, projects, tags, planning, notes, recurring
tasks, time tracking, worklogs, habits, archive, workspace and synchronization.
Tested with OpenCode V2 and Hermes Agent on Linux, Node.js 24 (use 24.15+ for Angular) and 26, and
Super Productivity 20.4.0 (schema 4). Other stdio clients must support
the MCP tools protocol.

## Install

Download all three assets to an empty directory. Compare the archive's hash
with the release report in the tagged source, then run:

```sh
sha256sum -c SHA256SUMS
npm install --ignore-scripts ./sp-toolkit-mcp-1.0.0.tgz
./node_modules/.bin/sp-toolkit-mcp --version
```

Alternatively, substitute the actual HTTPS asset URL in
`npx --yes --ignore-scripts --package=<release-tgz-url> -- sp-toolkit-mcp`.
This command does not check the separate SHA-256 manifest. npm resolves
dependencies; the source checkout supports `npm ci --ignore-scripts`
followed by `npm run build`.

In the MCP client's environment, set `SP_SYNC_URL` to your trusted SuperSync
base URL, provide `SP_SYNC_TOKEN` (full sync token) and `SP_ENCRYPTION_PASSWORD`
securely, and start with `SP_MODE=read-only`. Run `config check` and `doctor`
on the installed executable. Use the executable without arguments for stdio.
Expect 52 read tools with the default profile. See README and `docs/en/clients.md`
in the tagged source for complete client configurations.

## Limits

- Protect decrypted tool results. Verify the agent's target and intent before writes.
- Keep a stable `SP_CLIENT_ID` per writer: clocks retain 20 authors.
  Back up the entire state directory with writers stopped.
- Cascades require destructive permission, preview, confirmation and a real
  exclusive writer. The flag provides no server lock. Batches can partially
  succeed. Check the original operation and queue after an interrupted request.
- `update_task_settings` and `reorder_boards` are lab-only validations.
  Future upstream revisions may require compatibility work.

MIT. Includes Super Productivity and Nano ID under their respective MIT notices.
