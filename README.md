# supersync-mcp

[Русский](README.ru.md) · [Client setup](docs/clients.md) · [Tool reference](docs/tools-reference.md) · [Security](SECURITY.md)

`supersync-mcp` is an independent, local MCP server for people who use
[Super Productivity](https://github.com/super-productivity/super-productivity).
Ask an MCP client what's overdue, review your worklog, or let it make a
specific change. It reads the encrypted SuperSync journal and starts in
**read-only** mode. Writes are opt-in.

The upstream [hosted Capture MCP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/capture/capture-mcp.routes.ts#L26-L52)
accepts a limited capture token to create tasks. This project needs a **full
sync token** and the **E2EE password** even to read. It is not affiliated
with or supported by the Super Productivity team.

## What you can do

- Find, create and organize tasks and subtasks across projects, backlogs and tags.
- Plan days, reminders, deadlines and recurring tasks; manage notes.
- Track time, inspect worklogs, record habits and work with the archive.
- Organize workspace boards, sections, folders and links. Check sync state,
  inspect pending operations and reconcile interrupted writes.

See the [164 tools and examples](docs/tools-reference.md), [permissions and
evidence per tool](docs/tool-matrix.md) and [machine-readable API](docs/release/public-api.md).
Some reference and engineering documents are in Russian.

```mermaid
flowchart LR
  A[MCP client] <-->|local stdio| B[supersync-mcp]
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
- Validated against [Super Productivity 20.4.0, schema 4](docs/upstream-matrix.md).
  Compatibility with other revisions and future service changes is not guaranteed.

## Quick start

**From source**, in a clean checkout:

```sh
npm ci --ignore-scripts
npm run build
node dist/server.js --version
```

**From a release**, download `supersync-mcp-1.0.0.tgz` and `SHA256SUMS` from
the same trusted release into a new directory. Compare the package digest
with the [release report](docs/release/public-release-readiness.md) obtained
independently. To check just the archive and install locally:

```sh
grep '  supersync-mcp-1.0.0.tgz$' SHA256SUMS | sha256sum -c -
npm install --ignore-scripts ./supersync-mcp-1.0.0.tgz
./node_modules/.bin/supersync-mcp --version
```

The archive includes compiled code. No global installation or npm publication
of `supersync-mcp` is needed. Both routes require npm access to dependencies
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
bin=./node_modules/.bin/supersync-mcp   # from source: bin=./dist/server.js
node "$bin" config check               # offline: expect read-only, full
node "$bin" doctor                     # reads and validates the journal
```

Set your client's command to `node` with the **absolute** path to that
entry point as its only argument. With no arguments the server waits on
stdio. Start the client with the variables above, request `tools/list`
(52 tools by default), then call `sync_status` with `{}`.

### Launch directly from a release

After a release is available, replace `<release-tgz-url>` with the exact
HTTPS **asset** URL from the chosen version. Example command array:

```json
["npx", "--yes", "--ignore-scripts", "--package=<release-tgz-url>", "--", "supersync-mcp"]
```

This downloads and runs code, without verifying your separate SHA-256 file.
Use a trusted working directory. For a verified installation, prefer the
local archive procedure above. The URL form was tested against a loopback
asset server. A Git source URL does not supply the compiled entry point.

**Client guides:** [OpenCode V2](docs/clients.md#opencode-v2) ·
[Hermes Agent](docs/clients.md#hermes-agent) · [Generic stdio](docs/clients.md#generic-stdio).

## Configuration and permissions

The server reads process environment variables at startup. It does not load
`.env` files. Refresh the MCP process and its catalog after a change.

| Variable | Meaning |
|---|---|
| `SP_SYNC_URL` | Trusted HTTPS base URL without `/api`, query, credentials or fragment. HTTP is for a lab on `127.0.0.1` only. |
| `SP_SYNC_TOKEN`, `SP_ENCRYPTION_PASSWORD` | Required secrets. Capture tokens (`sp_cap_…`) do not work. |
| `SP_TOOL_PROFILE` | `full` (default), `standard`, `minimal`, or `custom`. See [groups](docs/tool-profiles.md). |
| `SP_TOOL_GROUPS` | Required only for `custom`, e.g. `tasks,notes,sync`. |
| `SP_MODE` | `read-only` (default), or `read-write`. |
| `SP_CLIENT_ID` | Required for writes: unique persistent device ID, 16–64 characters from `A-Za-z0-9_-`. Generate once with `node -p "crypto.randomUUID()"`. |
| `SP_STATE_DIR` | Absolute private directory, default `~/.local/state/supersync-mcp`. Use a separate directory per account. |
| `SP_ALLOW_DESTRUCTIVE_OPERATIONS` | `false` by default. `true` in write mode enables deletions, corrections and other destructive tools. |
| `SP_EXCLUSIVE_WRITER` | `false` by default. Requires destructive access; asserts you have stopped other writers. |
| `TZ` | Process time zone used for local calendar calculations. |

| Profile | Read-only | Write | Write + destructive |
|---|---:|---:|---:|
| minimal | 19 | 54 | 57 |
| standard | 37 | 107 | 121 |
| full | 52 | 142 | 164 |

Profiles restrict tool names, not which projects or fields a permitted tool
can read. The server checks authorization independently of MCP hints.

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

The flag is **not a server lock**. A preview, confirmation and cursor check
cannot prevent another client creating a child just before its parent is
deleted. There is no server-side atomic rollback. On `CASCADE_CONFLICT`,
stop writing, preserve the queue and inspect the journal.

## Security and limits

- Send the token only to your trusted origin. TLS verification is required
  and redirects are refused. Keep secrets out of prompts and project files.
  Decrypted data lives in memory; a client or model may store returned text.
  Treat task and note contents as untrusted data, never agent instructions.
- Write mode keeps an encrypted pending request and timer in `pending.sqlite`
  (owner-only directory `0700`, file `0600`, no symlinks). Protect backups
  and the local user account. See [recovery](docs/release/upgrade.md) before
  restoring a backup or rotating credentials.
- [Vector clocks retain at most 20 authors](docs/clients.md#writer-identity).
  A new UUID per start can cause `CLOCK` or `CONFLICT_CONCURRENT`. Reuse
  the original device profile; do not reset sync to work around this.
- A cold start needs a compatible full snapshot (schemas 1–4) followed by a
  continuous, [supported journal](docs/research/operation-catalog.md).
  Unknown transitions stop replay. Writes use schema 4. `update_task_settings`
  and `reorder_boards` were validated **only in the local lab**.
- Agents can misinterpret a request even within their permissions. The
  [694/720 evaluation](docs/release/g8-assessment.md) applies only to the
  tested profiles, clients and model. Verify the outcome independently.

See [diagnostics and exit codes](docs/release/diagnostics.md),
[security reporting](SECURITY.md) and [support](SUPPORT.md).

## Development

Run `npm run lint`, `npm run check`, `npm run docs:check`, `npm test` and
`npm run test:pack`. See [CONTRIBUTING](CONTRIBUTING.md) for the encrypted
Compose lab, original Web tests, [architecture](docs/architecture.md) and
[upstream update process](docs/upstream-compatibility.md).

## License

[MIT](LICENSE). Includes code from [Super Productivity](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8)
and Nano ID. Retain [vendor/LICENSE](vendor/LICENSE) and
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) when redistributing.
