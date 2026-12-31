# Migration tests for installed packages

[Русский](../../ru/release/upgrade-test.md) · [Documentation](../README.md)

## 29.12.2026 · 1.0.0 `aaaaee07`

For `rc-stable` and `alpha-stable`, six runs were performed: normal, `--lost-response`,
`--crash-prepared`, `--crash-after-accept`, `--rollback`, `--stale-backup`. In all 12
verification checks, seq 1→2→3→3, one POST creation and one shutdown each, followed by zero
after restart. For previously verified `alpha-beta` and `beta-rc` — four routes, 24/24.

The first argument should be set to `--route alpha-beta` (default), `--route beta-rc`,
`--route rc-stable`, or `--route alpha-stable`. Local tgz versions of `0.1.0-alpha.3`,
`1.0.0-beta.1`, `1.0.0-rc.1`, or `1.0.0` are required at both ends. The presence of both files
is verified before installation and account creation.

On `790ccf5f` all six variants of `alpha-beta` were verified: standard, `--lost-response`,
`--crash-prepared`, `--crash-after-accept`, `--rollback`, `--stale-backup`. In all cases seq
1→2→3→3; POST create=1, stop=1, restart=0. Recovery after failure following acceptance took
841 ms. This is not a result of daily Soak.

On `01fb9245`, `--route alpha-beta --stale-backup` blocked a repeated stop, seq 1→2→3→3, with
no extra POST. For the other routes only rejection without an RC or stable package was
checked.

## Original smoke: alpha.3 → beta.1

A separate 24-hour run on installed `0daa0a24` finished with `SOAK_PASS 24` after 86426 s,
final seq 2873. Recovery during migration took 792 ms. No POST was repeated after restart.
This result is for an early beta, not beta→RC.

**PASS**, Node 26.13.0, local SuperSync `127.0.0.1:19876` with `test/create-user`. From the
root with devDependencies installed, accessible temporary directory, and two ready archives:

```sh
NODE_TLS_REJECT_UNAUTHORIZED=1 npm_config_strict_ssl=true node scripts/upgrade-test.mjs
NODE_TLS_REJECT_UNAUTHORIZED=1 npm_config_strict_ssl=true node scripts/upgrade-test.mjs --lost-response
NODE_TLS_REJECT_UNAUTHORIZED=1 node scripts/upgrade-test.mjs --crash-prepared
NODE_TLS_REJECT_UNAUTHORIZED=1 node scripts/upgrade-test.mjs --crash-after-accept
NODE_TLS_REJECT_UNAUTHORIZED=1 node scripts/upgrade-test.mjs --rollback
NODE_TLS_REJECT_UNAUTHORIZED=1 node scripts/upgrade-test.mjs --stale-backup
```

Verified files (SHA-256):

```text
79d6396430c46bb73986a503a6bc8546e9811d50ae91c4e48f3c89f57757e3f6  supersync-mcp-0.1.0-alpha.3.tgz
0daa0a24a6fc88354e2cbe551a7871a3027edc321e1b956c11e60486b86b5e6f  supersync-mcp-1.0.0-beta.1.tgz
```

The script outputs hashes for verification, installs archives via
`npm install --ignore-scripts` into separate directories, and checks versions. It runs
installed CLI tools through stdio with shared HOME, clientId, URL, and key parameters.
Repository sources are used for synthetic fixtures, encrypting the initial snapshot, and the
MCP client. Package building is not executed.

1. Alpha at seq=1 starts the timer for task `t`, performs `prepare_task`, and exits normally.
2. Beta reads one entry with the original operationId and the entire timer completely. No POST
   is sent explicitly. `sync_now` confirms the original operation and task IDs (seq=2),
   `stop_timer` ends the original session (seq=3). One POST to `/api/sync/ops` per action.
3. A new beta process calls `sync_now` without an ID and reads at seq=3. The queue is empty,
   the timer is inactive, the created task title matches and the time for `t` equals its
   initial value plus duration. No repeated POST.

`--lost-response` — PASS. Alpha sends the prepared operation. After HTTP 200 the proxy drops
the response and blocks network access until alpha exits. In beta the queue contains the same
ID with `observed` status at seq 2. Journal verification adds no POST. The timer stops exactly
once.

`--crash-prepared` and `--crash-after-accept` — PASS. The test harness sends SIGKILL only to
its child process alpha after queue persistence or after the server response is received
before delivering the response to the client. Beta detected respectively `pending` and
`observed`. Startup with recovery took 836 and 842 ms. In both cases seq 1→2→3→3, one POST
creation, one timer stop.

`--rollback` — PASS before beta’s first remote write. With processes stopped, the entire alpha
directory was backed up. After a read in beta, its directory was set aside and alpha opened
the restored copy. The timer session and entry ID matched, with no POST. Another upgrade to
beta and submission succeeded without duplicates. Opening the beta database with the old
client was not tested.

`--stale-backup` — PASS. Beta sent the prepared task and verified an empty queue. After
stopping the process, the test harness restored alpha's copy prior to the send. Upon restart,
beta found the original ID in the journal (`observed`, seq 2), confirmed it without a POST,
and single-terminated the timer. This is a PASS only for queue verification.

**Original defect `0daa0a24`:** after stopping the timer, the harness restored the same backup
again and performed only a read. Result: `STALE_TIMER LOCAL_ACTIVE_REMOTE_RECORDED`. At seq 3
the time had already been added to the task, but the old local session appeared active again.
The test did not call `stop_timer` again. The harness reinstated the up-to-date directory.
Automatic timer recovery from an arbitrarily old backup is unverified.

**Replay `f3eea774`:** After restoring the beta copy, verified the original creation ID
(`APPLIED_REFRESH`), showed `detached:true`, and rejected the retry of `stop_timer` from
`OUTBOX`. Two POST requests for the entire scenario, including the single stop.
`--crash-after-accept` also passed.

Counter — a local HTTP proxy between the CLI and the lab. Creation of a unique account and
loading of the E2EE snapshot occur directly prior to CLI startup. Temporary configurations and
HOME are deleted, while the synthetic account with data remains in the lab. Live and the
original Web do not participate in these scenarios.
