# Upgrading SP Toolkit MCP

[Русский](../../ru/release/upgrade.md) · [Documentation](../README.md)

## 1.2 → 1.3

Resolve pending operations before switching versions. Stop the old process and
preserve the device ID, credentials and `SP_STATE_DIR`. Do not alternate clients
of different versions on this directory. Existing calls keep their result shape.
For [resumable batches](../features.md), save a new UUID before sending and pass
it as `batchId`. The encrypted plan and receipts remain in local SQLite, including
after completion. A different device or an empty directory cannot deduplicate
these requests. Do not retry on a new installation without checking server state.

## 1.1 → 1.2

Stop the old server and keep `SP_CLIENT_ID`, `SP_STATE_DIR` and the outbox.
Update the [client command](../clients.md) and restart. The 1.1 checkpoint
lacks the preceding project edit needed for concurrent replay. The first
online sync rebuilds it automatically. No server migration or manual cleanup
is needed. See [project operations and limitations](../features.md).

## Earlier upgrades: alpha.3 → beta.1 → rc.1 → 1.0.0

When switching from `supersync-mcp` to `sp-toolkit-mcp`, stop the old process. An existing `~/.local/state/supersync-mcp` is reused in place, including the queue and timer. New installs use `~/.local/state/sp-toolkit-mcp`. If both exist, set `SP_STATE_DIR` explicitly. Set it to the actual path before backup.

Follow the same backup steps for beta→RC. The local database format is unchanged. For
`427c6512` → `cd684502`, six [installed upgrade scenarios](upgrade-test.md) passed, including
a lost response, two crashes, rollback before writing and a stale backup.

For RC → 1.0.0 or a direct upgrade from alpha.3 → 1.0.0, also preserve the original
`SP_CLIENT_ID`, mode, profile and connection settings. Stop clients and keep the original tgz
and its SHA-256. Record the queue and timer state. Stop all MCP processes, including automatic
restarts. Copy **all of** `SP_STATE_DIR` (default `~/.local/state/sp-toolkit-mcp`) to a new
private directory, including SQLite journal/WAL files if present. On Linux, with processes
stopped:

```sh
umask 077
backup=$(mktemp -d "$HOME/supersync-backup.XXXXXXXX") || exit 1
cp -a -- "${SP_STATE_DIR:?}/." "$backup/" || exit 1
```

Keep the URL, `SP_CLIENT_ID`, token, password and mode in a secure store. Changing the token
can invalidate the queue binding. Do not substitute another device or move queues between
accounts. Use mode 0700 for the directory and 0600 for files. Install the tgz under a separate
prefix. Check `--version`, `config check`, `queue status`, `doctor` and the timer state before
allowing new writes. The default profile is `full`. Remove unknown CLI arguments: they now
cause startup to fail. `SP_TOOL_GROUPS` is valid only for the `custom` profile.

**Breaking change for cascades:** seven operations require a one-use `confirmationId` from
`dryRun`. [Update automation](../security.md#confirming-a-plan) accordingly. An older client
without that ID receives `CONFIRMATION_REQUIRED`. Arguments outside the approved plan require
another preview.

The alpha.3 SQLite format is preserved (`user_version=0`); rows need no conversion. Beta
refuses access on an unknown version. Alpha.3 lacks that check: do not open a new database
with it. The lab [tested rollback](upgrade-test.md) before the first beta write: stop
processes, set aside the beta directory, restore the entire directory from the alpha backup
and verify the original queue and timer IDs. Rollback after writing is unverified. Restoring
an old snapshot after a server write can requeue an accepted request. Never resend it before
reconciling its ID with the journal. In doubt, keep both copies and stop writes.

**Do not call `stop_timer` from an old backup.** On beta.1 the lab reproduced a local session
becoming active again even though the server had already recorded its time. Preserve both
directories, compare the session with the current copy and check the worklog. If time has
already been recorded, put back the current directory with processes stopped. A daily total
alone cannot identify a session.

Since `f3eea774`, `doctor` and `sync status` reconcile the timer with the journal.
`timer:observed` means the stop was verified but the queue entry remains. Reconcile the
original ID with `sync_push`. `timer:detached` (exit code 3) means it is unsafe to add time.
`get_active_timer` marks this session `detached:true` and `stop_timer` returns `OUTBOX`. After
manual verification, `cancel_timer` with destructive permission clears the local timer without
adding time. The offline `queue status` command does not check the journal.

SP does not include a session ID in a time delta. Any positive delta for the same task and
device after the start is ambiguous. For older timers with no journal position, any such entry
in the available history detaches the timer, regardless of clocks. On a root change only an
immediately following REPAIR with verified matching state and clocks is accepted. Stop or
cancel the timer before manually adding time to the same task.
