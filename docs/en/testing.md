# Isolated test environment

[Русский](../ru/testing.md) · [Documentation](README.md)

After building Web and MCP, run
`NODE_TLS_REJECT_UNAUTHORIZED=1 python3 scripts/web-regression.py "$sp"` from the repository
root. The script serves `.tmp/angular-dist/browser` at 127.0.0.1:4242. Keep the port free. It
runs 23 profiles sequentially, stopping at the first error. To rerun a subset, pass names
without `--` after the path, e.g. `base extended after-completion mcp-completion`. It prints
the private log directory at startup. Do not change the build during the series.

Additional local profiles for `npm run test:e2e -- "$sp" <flag>`: `--archive-issue` creates an
old leaf task in empty IndexedDB before the first import. `--archive-compress-tree` checks the
sum for two children. `--lww` checks rules with a numeric cursor after compression. Each needs
its own disposable account.

Both `npm run test:e2e -- "$sp"` and `npm run test:e2e -- "$sp" --extended` are required. The
latter uses a fresh account for hierarchy, batches, timer and planner. Run them sequentially:
server limits apply across accounts. External clients are checked [separately](clients.md).

For CI without Docker, `npm test` starts the [HTTP test harness](../../test/client.test.ts). This
is a loopback server simulation with real upstream Zod and encryption. Passwords are
regenerated. Oracle refers to the body of the `on(updateTaskUi, …)` handler in
task.reducer.ts, original task.adapter.ts and cleared-update-fields.ts, executed with NgRx
22.0.1. The oracle and index can be rebuilt from a verified checkout:

```sh
sp=$(mktemp -d)
git -C "$sp" init -q
git -C "$sp" fetch --depth=1 https://github.com/super-productivity/super-productivity 6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8
git -C "$sp" checkout --detach FETCH_HEAD
node scripts/oracle.mjs "$sp" > test/oracle.js
node scripts/catalog.mjs "$sp" > docs/en/research/operation-catalog.md
node scripts/catalog.mjs "$sp" --ru > docs/ru/research/operation-catalog.md
```

## Real server

In a one-time isolated VM with Docker Compose, after checkout above:

```sh
docker build -t sp-toolkit-mcp-lab:6104ba7 -f "$sp/packages/super-sync-server/Dockerfile" "$sp"
export LAB_DB_PASSWORD=$(openssl rand -hex 32)
export LAB_JWT_SECRET=$(openssl rand -hex 32)
docker compose up -d --wait --wait-timeout 180
NODE_TLS_REJECT_UNAUTHORIZED=1 RUN_SP_LAB=1 npm test
```

Do not use a shared database: TEST_MODE enables auxiliary routes. The database is stored in
tmpfs and should only be stopped after the experiment is complete: data will be lost upon
shutdown. The test producer in [lab.test.ts](../../test/lab.test.ts) creates a random account
accessible only on 127.0.0.1:19876, sends encrypted synthetic data via snapshot and ops; it
verifies the database, delta, and re-read from scratch. It is not included in the package. It
cannot be used to substitute official client verification.

## Comparison with the official client

After launching Compose, build the dev version in a separate checkout. Python 3 and Chromium
(`CHROMIUM` — path to the executable file) are required. In a separate terminal:

```sh
cd "$sp"
npm ci --ignore-scripts
HUSKY=0 npm run prepare
npm run buildFrontend:e2e
python3 -m http.server 4242 --bind 127.0.0.1 --directory .tmp/angular-dist/browser
```

`prepare` is required for typia. From the root of the project, specify the same path:

```sh
NODE_TLS_REJECT_UNAUTHORIZED=1 npm run test:e2e -- "$sp"
```

The script uses upstream Playwright helpers, opens a clean profile, creates a task and subtask
via the UI, configures E2EE, and compares IDs, order of IDs, titles, links, and
`_hideSubTasksMode` with the live NgRx store. It then clicks the collapse button, compares the
delta, creates, renames, and completes a task, adds a project and a subtask, verifies
schedule, unschedule, and plan via upstream helper. The SDK compares IDs and names in lists
through stdio. Verification after browser closure and a new MCP restart should yield
`MATCH_COLD_STDIO` with the latest seq. This is a browser-based test; the browser is not
required by the client. Do not use third-party services on ports 4242/19876. Shut down the
static server after verification.

To regenerate `vendor/reducers.js` after `prepare` in upstream, run
`node scripts/reducers.mjs "$sp"` from the root of the project. Verify the diff and re-run
E2E. A regular build uses a pre-made MIT fragment and does not require upstream.

## Lab round trip

`npm run test:e2e -- "$sp"` also runs `test/roundtrip.mjs` on loopback. After seq 12, the
second writer uses creators and clock from the checked-out version. The journal and selected
NgRx fields are verified after each step. The project creation request and time entry are
repeated; upon renaming, the test discards the parsed response and searches for the original
ID in the journal. This is not a network disconnect. Then, through stdio, three note commands
and eight task and time commands are executed. On steps 27–28, the daily recurrence instance
and cursor shift are verified. Step 29 sends an immutable counter action v3 and compares it
with Web v4. A separate Compose test checks the encrypted snapshot v1 with misc settings,
delta v3, and local `REPAIR` v4. The HTTP test harness verifies all three older versions.
`ARCHIVE_DB_MATCH 33` verifies `lastTimeTrackingFlush` in `archive_young` and `archive_old`
via reading IndexedDB of the original SP. The action is allowed only for one's own task that
is 22 days old, if no other objects or sessions exist in the loopback lab archives. Only own
test objects are deleted. Control results: `MATCH_COLD_STDIO 108` and `MATCH_COLD_STDIO 117`
respectively, then `WEB_ROUNDTRIP_OK`. The number may differ due to the initialization menu
operation: its type and composition are verified by the browser scenario. This module is not
included in the package and does not provide MCP write commands.

## Recurrence after completion

On the running local test harness:

```sh
NODE_TLS_REJECT_UNAUTHORIZED=1 npm run test:e2e -- "$sp" --after-completion
```

For a scheduled task `create_recurrence` accepts, for example,
`{"id":"t","expectedSeq":3,"repeatEvery":2,"repeatFromCompletionDate":true}`. Call
`resume_recurrence` with the fresh seq and **the ID of the recurrence rule**. According to the
[SP form
contract](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/dialog-edit-task-repeat-cfg/after-completion-form-mapping.ts#L55-L87),
`CUSTOM` is recorded along with both wait flags. Weeks are converted into days, up to 365
days.

Complete the latest instance in SP or call `complete_task` for a leaf that waits for
completion. `--mcp-completion` compares two cases: for a plan on D+4 and an interval of two
days, shifting the reference date gives D+2. With `waitForCompletion:true` alone it gives D+6.
If the second write fails, check the queue first. Retry with a fresh seq only if the dates
have not shifted. Recovery requires the last event to be completion of this instance by the
same client. Otherwise the result is `CONFLICT`. With only `waitForCompletion`, MCP checks the
due date at completion. If it has arrived, MCP generates an occurrence without shifting the
calendar. For a future date generation requires an explicit call. A [local
effect](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.effects.ts#L720-L773)
sends a separate `TASK_REPEAT_CFG/UPD` setting `startDate` and `lastTaskCreationDay` to the
logical completion day without changing `lastTaskCreation`. Use `get_recurrence` to wait for
that state. Then call `generate_occurrence` with the rule ID, fresh `expectedSeq` and `date`
two calendar days after the new date. You can preview with `dryRun:true` first. The series
does not start a background MCP scheduler. Like
[SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/task-repeat-cfg.service.ts#L541-L556),
MCP checks active tasks and both archives. If the logical `doneOn` day differs from the effect
date, check the time zone and day boundary. MCP does not guess. `skip_occurrence` is
unavailable for this series.

## Calendar boundaries

`NODE_TLS_REJECT_UNAUTHORIZED=1 npm run test:e2e -- "$sp" --calendar-edges` verifies two
monthly and one yearly recurrence series on a new local account. Dates are explicitly defined
in [the scenario](../../test/domains.mjs); the `startDate`, cursor, `dueDay`, ID, absence of
duplicate entries, and NgRx state are checked. After removing personal rules and tasks,
`MATCH_COLD_STDIO 57` and `WEB_ROUNDTRIP_OK` are expected. The startup is initiated by MCP,
and Web accepts the changes.

## Next E2E steps

A separate clean profile of the official client at the same revision → own test user → create
a project, tag, task with subtask up to first connection → enable E2EE and wait for snapshot →
compare projection with export by ID, title, and links → collapse subtasks → repeat comparison
after pull and cold start. Save only anonymized fixtures. If another action is found in the
journal, record rejection and investigate the entire set of its reducers before expansion.
Then repeat the process with two clients, concurrent edits, compaction, and network
disconnection.
