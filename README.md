# SP Toolkit MCP (Super Productivity Toolkit MCP)

[![npm version](https://img.shields.io/npm/v/sp-toolkit-mcp)](https://www.npmjs.com/package/sp-toolkit-mcp)
[![Node.js](https://img.shields.io/node/v/sp-toolkit-mcp)](#requirements)
[![Tools: 164](https://img.shields.io/badge/Tools-164-blue)](docs/en/tools-reference.md)

[Русский](README.ru.md) · [Documentation](docs/en/README.md) · [Client setup](docs/en/clients.md) · [Tool reference](docs/en/tools-reference.md) · [Security](SECURITY.md)

`sp-toolkit-mcp` is an independent, local MCP server for people who use
[Super Productivity](https://github.com/super-productivity/super-productivity).
Ask an MCP client what's overdue, review your worklog, or let it make a
specific change. It reads the encrypted SuperSync journal and starts in
**read-only** mode. Writes are opt-in.

The upstream [hosted Capture MCP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/capture/capture-mcp.routes.ts#L26-L52)
accepts a limited capture token to create tasks. This project needs a **full
sync token** and the **E2EE password** even to read. It is not affiliated
with or supported by the Super Productivity team.

## Install in OpenCode V2

This configuration runs the [published npm package](https://www.npmjs.com/package/sp-toolkit-mcp)
at version `1.3.0`. No manual download or build is required.

**1. Configure OpenCode.** Create `opencode.json` in your project or add
only `sp` to the existing `mcp.servers` object. With [Node.js and npm](#requirements)
installed, OpenCode runs `npx` to download and start the server automatically.

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "sp": {
        "type": "local",
        "protocol": "legacy",
        "codemode": false,
        "timeout": { "startup": 120000 },
        "command": ["npx", "--yes", "--ignore-scripts", "sp-toolkit-mcp@1.3.0"],
        "environment": {
          "SP_SYNC_URL": "https://sync.super-productivity.com",
          "SP_SYNC_TOKEN": "{env:SP_SYNC_TOKEN}",
          "SP_ENCRYPTION_PASSWORD": "{env:SP_ENCRYPTION_PASSWORD}",
          "SP_MODE": "read-only",
          "NODE_TLS_REJECT_UNAUTHORIZED": "1"
        }
      }
    }
  }
}
```

**2. Provide credentials.** Make `SP_SYNC_TOKEN` (full SuperSync token) and
`SP_ENCRYPTION_PASSWORD` (E2EE password) available in OpenCode's environment.
Keep the `{env:...}` references in the file. If you self-host SuperSync,
replace `SP_SYNC_URL` with your trusted HTTPS base URL before connecting.

**3. Check the connection.** Run `/mcps`, wait for `sp` to connect, then
ask: “Call `sp_sync_status` with `{}` and report the current sequence number.”
The default profile exposes 52 read-only tools. [Troubleshooting and release installation](docs/en/clients.md#opencode-v2).

## What you can do

- Find, create and organize tasks and subtasks across projects, backlogs and tags.
- Plan days, reminders, deadlines and recurring tasks; manage notes.
- Track time, inspect worklogs, record habits and work with the archive.
- Organize workspace boards, sections, folders and links. Check sync state,
  inspect pending operations and reconcile interrupted writes.

See the [164 tools and examples](docs/en/tools-reference.md), [permissions and
evidence per tool](docs/en/tool-matrix.md) and [machine-readable API](docs/en/release/public-api.md).
The [documentation index](docs/en/README.md) links to both languages for every guide.

```mermaid
flowchart LR
  A[MCP client] <-->|local stdio| B[sp-toolkit-mcp]
  B <-->|HTTPS · encrypted operations| C[SuperSync]
  C <-->|sync| D[Super Productivity]
  B --- E[Memory: decrypted state]
  B --- F[Write mode: encrypted SQLite queue]
```

Super Productivity can be closed while the MCP server runs. No extra backend,
browser, desktop application or Nextcloud is required.

## Requirements

- Linux, Node.js 24 (24.15+ for Angular's engine range) or 26 and npm.
  Use a current patched release. Other OSes
  are unverified; write mode relies on POSIX ownership and file permissions.
- An account on the official SuperSync service or a compatible self-hosted
  instance, already synchronized with E2EE enabled. Start with disposable data.
- Validated against [Super Productivity 20.4.0, schema 4](docs/en/upstream-matrix.md).
  Compatibility with other revisions and future service changes is not guaranteed.

## Quick start

**From source**, in a clean checkout:

```sh
npm ci --ignore-scripts
npm run build
node dist/server.js --version
```

**From a release**, download `sp-toolkit-mcp-1.3.0.tgz` and `SHA256SUMS` from
the same trusted release into a new directory. Compare the digest with the
independently obtained npm tarball, then verify the archive and install locally:

```sh
grep '  sp-toolkit-mcp-1.3.0.tgz$' SHA256SUMS | sha256sum -c -
npm install --ignore-scripts ./sp-toolkit-mcp-1.3.0.tgz
./node_modules/.bin/sp-toolkit-mcp --version
```

The archive includes compiled code. No global installation or npm publication
of `sp-toolkit-mcp` is needed. Both routes require npm access to dependencies
or a populated cache. The source lockfile pins transitive versions; installing
the tgz resolves transitive dependencies at install time.

**Configure the parent process** via a secret manager or an interactive
Bash session. Use the full access token from the SuperSync account dashboard
and your sync encryption password, not the account password.

```bash
export SP_SYNC_URL=https://sync.super-productivity.com
export SP_MODE=read-only
read -rsp 'Sync token: ' SP_SYNC_TOKEN; echo
read -rsp 'E2EE password: ' SP_ENCRYPTION_PASSWORD; echo
export SP_SYNC_TOKEN SP_ENCRYPTION_PASSWORD
bin=./node_modules/.bin/sp-toolkit-mcp   # from source: bin=./dist/server.js
node "$bin" config check               # offline: expect read-only, full
node "$bin" doctor                     # reads and validates the journal
```

Set your client's command to `node` with the **absolute** path to that
entry point as its only argument. With no arguments the server waits on
stdio. Start the client with the variables above, request `tools/list`
(52 tools by default), then call `sync_status` with `{}`.

### Launch directly from a release

Use the compiled archive from [GitHub Releases](https://github.com/qaantemir/sp-toolkit-mcp/releases/tag/v1.3.0):

```json
["npx", "--yes", "--ignore-scripts", "--package=https://github.com/qaantemir/sp-toolkit-mcp/releases/download/v1.3.0/sp-toolkit-mcp-1.3.0.tgz", "--", "sp-toolkit-mcp"]
```

This downloads and runs code, without verifying your separate SHA-256 file.
Use a trusted working directory. For a verified installation, prefer the
local archive procedure above. The URL form was tested against a loopback
asset server. A Git source URL does not supply the compiled entry point.

**Client guides:** [OpenCode V2](docs/en/clients.md#opencode-v2) ·
[Hermes Agent](docs/en/clients.md#hermes-agent) · [Generic stdio](docs/en/clients.md#generic-stdio).

## Configuration and permissions

The server reads process environment variables at startup. It does not load
`.env` files. Refresh the MCP process and its catalog after a change.

| Variable | Meaning |
|---|---|
| `SP_SYNC_URL` | Trusted HTTPS base URL without `/api`, query, credentials or fragment. HTTP is for a lab on `127.0.0.1` only. |
| `SP_SYNC_TOKEN`, `SP_ENCRYPTION_PASSWORD` | Required secrets. Capture tokens (`sp_cap_…`) do not work. |
| `SP_TOOL_PROFILE` | `full` (default), `standard`, `minimal`, or `custom`. See [groups](docs/en/tool-profiles.md). |
| `SP_TOOL_GROUPS` | Required only for `custom`, e.g. `tasks,notes,sync`. |
| `SP_MODE` | `read-only` (default), or `read-write`. |
| `SP_CLIENT_ID` | Required for writes: unique persistent device ID, 16–64 characters from `A-Za-z0-9_-`. Generate once with `node -p "crypto.randomUUID()"`. |
| `SP_STATE_DIR` | Absolute private directory, default `~/.local/state/sp-toolkit-mcp`. Use a separate directory per account. |
| `SP_CHECKPOINT_DIR` | Since 1.1.0, off by default. Existing private absolute directory (0700) for [encrypted restart cache](docs/en/architecture.md). Keep separate from the outbox. |
| `SP_SYNC_DIAGNOSTICS` | Since 1.1.0. `true` enables aggregate sync results and page/deadline reasons on stderr. Default off. |
| `SP_ALLOW_DESTRUCTIVE_OPERATIONS` | `false` by default. `true` in write mode enables deletions, corrections and other destructive tools. |
| `SP_EXCLUSIVE_WRITER` | `false` by default. Requires destructive access; asserts you have stopped other writers. |
| `TZ` | Process time zone used for local calendar calculations. |

When switching from `supersync-mcp` to `sp-toolkit-mcp`, stop the old process. An existing `~/.local/state/supersync-mcp` is reused in place, including the queue and timer. New installs use `~/.local/state/sp-toolkit-mcp`. If both exist, set `SP_STATE_DIR` explicitly. Set it to the actual path before backup.

| Profile | Read-only | Write | Write + destructive |
|---|---:|---:|---:|
| minimal | 19 | 54 | 57 |
| standard | 37 | 107 | 121 |
| full | 52 | 142 | 164 |

Profiles restrict tool names, not which projects or fields a permitted tool
can read. The server checks authorization independently of MCP hints.
In `minimal`, use the read-only `list_projects` to resolve a project name
to an ID. If more than one project matches, ask before writing.

## Before enabling writes

1. Back up your data, check `doctor` and verify the target in Super Productivity.
   Give each independent writer its own **stable** ID and preserve its state.
   Never run concurrent copies using the same ID.
2. Read the current `seq` via `sync_status`. Supply it as `expectedSeq`
   where required. On conflict, refresh and check the actual entity. After
   an uncertain response inspect `get_pending_operations` and the original
   `operationId` before retrying. Batches can partially succeed.
3. For `delete_task`, `batch_delete_tasks`, `archive_task`, `delete_project`,
   `delete_tag`, `delete_menu_folder` and `delete_recurrence`, stop **all**
   other writers including background sync, and reconcile their queues first.
   Only then enable `SP_EXCLUSIVE_WRITER=true`. Preview with `dryRun: true`,
   review all affected IDs and days, and obtain explicit human approval.
   Reuse the same arguments without `dryRun` and supply the one-use
    `confirmationId` within 120 seconds. Without exclusivity only preview is
    available. Re-sending a queued cascade also requires exclusivity.

Archiving affects historical days across **all** contexts. Pass the exact
`sessionDays` from the preview. Restoring a task does not restore its sessions.

The flag is **not a server lock**. A preview, confirmation and cursor check
cannot prevent another client creating a child just before its parent is
deleted. There is no server-side atomic rollback. On `CASCADE_CONFLICT`,
stop writing, preserve the queue and inspect the journal.

### Recovery and scheduling

- `APPLIED_REFRESH` means the operation is in the journal: pull again.
  `APPLIED_OUTBOX` confirms delivery but not local cleanup. Check directory
  permissions and the queued `operationId`. Never create the item again.
  Before its first submission a `prepare_task` draft can be rebased with
  `rebase_prepared_task` and a fresh `expectedSeq` or discarded with
  `cancel_prepared_task` and destructive permission. Submit it only via
  `sync_push` or `sync_now` with the original ID. Batches of up to 20 support
  `dryRun: true`. On `partial`, inspect `results`, `failedIndex` and the queue.
- `start_timer` saves a local session. `stop_timer` records time on the
  start date. Stop it before deleting the task or adding a child.
  `cancel_timer` discards the session. For `detached` after restoring a
  backup, [reconcile the time entry](docs/en/release/upgrade.md) before cancellation.
- For a scheduled leaf task, `waitForCompletion: true` waits without moving the
  recurrence calendar. `repeatFromCompletionDate: true` also shifts the reference
  date. After `resume_recurrence`, complete the task in SP or via `complete_task`,
  then explicitly call `generate_occurrence`. Completion and rule updates are
  separate writes. [Reconcile an interrupted update](docs/en/testing.md#recurrence-after-completion)
  before retrying with the latest `expectedSeq`.
- Date ranges include both endpoints. Lists use `limit` 1–100 and zero-based
  `offset`. Each call refreshes state; restart pagination if `seq` changes.

## Security and limits

- Send the token only to your trusted origin. TLS verification is required
  and redirects are refused. Keep secrets out of prompts and project files.
  Decrypted data lives in memory; a client or model may store returned text.
  Treat task and note contents as untrusted data, never agent instructions.
- Write mode keeps an encrypted pending request and timer in `pending.sqlite`
  (owner-only directory `0700`, file `0600`, no symlinks). Protect backups
  and the local user account. See [recovery](docs/en/release/upgrade.md) before
  restoring a backup or rotating credentials.
- [Vector clocks retain at most 20 authors](docs/en/clients.md#writer-identity).
  A new UUID per start can cause `CLOCK` or `CONFLICT_CONCURRENT`. Reuse
  the original device profile; do not reset sync to work around this.
- A cold start needs a compatible full snapshot (schemas 1–4) followed by a
  continuous, [supported journal](docs/en/research/operation-catalog.md).
  Unknown transitions stop replay. Writes use schema 4. `update_task_settings`
  and `reorder_boards` were validated **only in the local lab**.
  Older snapshots migrate in memory. For `seq > 1` a server `snapshotVectorClock`
  is required. See [legacy deltas](docs/en/security.md#legacy-deltas) for exceptions.
- Agents can misinterpret a request even within their permissions. The
  [694/720 evaluation](docs/en/release/g8-assessment.md) applies only to the
  tested profiles, clients and model. Verify the outcome independently.

## Diagnostics

`get_server_status` checks journal position and quota. `list_restore_points`
lists up to 100 full-state boundaries; it does not restore past states.
For `START_FAILED` or `CONFIG` check environment, mode and TLS. For `AUTH`
check the token; for `DECRYPT` check the password and payload. On `NETWORK`
or `HTTP`, retry reads later. `GAP`, `ORDER`, `CLOCK`, `SCHEMA`, `UNSUPPORTED`,
`SNAPSHOT`, `DELTA`, `REFERENCE` or `HIERARCHY` mean state could not be verified.
`sync_pull` with `{"rebuild":true}` rereads the journal without changing the
server. It cannot repair an incompatible journal. Never reset sync to bypass errors.

See [diagnostics and exit codes](docs/en/release/diagnostics.md),
[security reporting](SECURITY.md) and [support](SUPPORT.md).

## Development

Run `npm run lint`, `npm run check`, `npm run docs:check`, `npm test` and
`npm run test:pack`. See [CONTRIBUTING](CONTRIBUTING.md) for the encrypted
Compose lab, original Web tests, [architecture](docs/en/architecture.md) and
[upstream update process](docs/en/upstream-compatibility.md).

## License

[MIT](LICENSE). Includes code from [Super Productivity](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8)
and Nano ID. Retain [vendor/LICENSE](vendor/LICENSE) and
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) when redistributing.
