# Isolated checks against the official SuperSync service

[Русский](../ru/live.md) · [Documentation](README.md)

Run locally, only with explicit permission, a separate OS profile and a dedicated test
account. Never run against personal data, in public CI or with unverified code. Before
writing, stop all other writers and check their queues and the baseline state. Keep a private
registry of IDs created by the test. Do not remove the marker or anyone else’s data. Never
reset sync or perform a full import.

1. Create an isolated browser profile without data or credentials from the primary SP account.
   On [SuperSync](https://sync.super-productivity.com) select Register → Register with Email
   (verify the email) or Register with Passkey. Check the test address on the page. Select
   **Copy Token** on the account dashboard, not Replace Token. See the [server
   template](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/templates/index.template.html).
2. Open a clean [SP](https://app.super-productivity.com) instance. Generate a UUID
   (`node -p "crypto.randomUUID()"`). Create only a synthetic task titled exactly
   `SP-TEST-<UUID>` without the angle brackets. Do not import personal data. Do this before
   connecting sync for a clean initial snapshot.
3. In Settings → Sync select SuperSync, verify the address, enter the Access Token, save, and
   set a separate password for end-to-end encryption when prompted by SP. Wait for successful
   synchronization. If offered to replace existing server data, stop and recheck the profile
   and account.
4. In the root of the project create a **new** file without overwriting the existing one:

   ```sh
   (umask 077; set -C; : > .env.live)
   ```

   Fill it in using a local editor with backups disabled. Keep secrets out of shell history,
   chat, agent configuration and artifacts. Quote values containing `#` as required by
   `node:util.parseEnv`.

   ```dotenv
   SP_TEST_SYNC_URL=https://sync.super-productivity.com
   SP_TEST_SYNC_TOKEN=
   SP_TEST_ENCRYPTION_PASSWORD=
   SP_TEST_MARKER=
   SP_TEST_CLIENT_ID=
   SP_TEST_PEER_ID=
   SP_LIVE_TESTS_ENABLED=true
   SP_LIVE_WRITE_TESTS_ENABLED=false
   ```

5. Run `NODE_TLS_REJECT_UNAUTHORIZED=1 npm run test:live`. The script checks ownership, file
   permissions, origin, flags and marker format. It runs `search_tasks` and `validate_state`,
   closes MCP and repeats from scratch. A single exact marker guards against connecting to the
   wrong test database. It does not authorize writes. `LIVE_READ_MARKER_OK` covers only those
   two queries. On failure check the CONFIG / CONNECT / MARKER / VALIDATE stage without
   sharing secrets.
6. After verification, close the test profile. Save the `.env.live` file with permissions
   `0600` for subsequent allowed runs. The script does not create or delete data in the cloud
   in read mode. Do not remove the marker.

In
[api.ts](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/api.ts),
the JWT includes userId. GET ops does not accept a target account ID. Decoding the claim
locally does not prove identity. `/api/account` is a deletion route: never use it for
verification. `SP_TEST_ACCOUNT_ID` is not required. Writes additionally require distinct,
persistent test client IDs `SP_TEST_CLIENT_ID` and `SP_TEST_PEER_ID` (16–64 characters from
`A-Za-z0-9_-`). On a new installation, generate each UUID **once**. For an existing lab use
its previous IDs from the private configuration. Never rotate them on restart or queue
recovery. Without them the write test stops at `WRITER_IDS`. For separately authorized write
tests set `SP_LIVE_WRITE_TESTS_ENABLED=true`. `npm run test:live` still only reads. After
building, `node scripts/live.mjs --queries` checks all queries and reports missing data
separately. `npm run test:live:write` exercises a note. `node scripts/live.mjs --write-tasks`
creates, edits, completes, reopens, schedules and unschedules a task, records a minute and
deletes the task. Both modes require the marker in Inbox, one project and empty notes,
archives and recurrence rules. `Optional: getting started tips` and disabled default SP
counters are also allowed. Do not delete existing data on failure. The note test creates,
edits and deletes only its own note, checks the marker and rereads the journal. After an
interruption inspect any remaining SP-LAB- items manually. Never delete by prefix alone. The
regular MCP server, local tests and CI do not load this file.

Additional cycles after building: `node scripts/live.mjs <mode>` with `--domains` (tags,
archive and recurrence), `--collections` (projects, moves, backlog), `--habits`, `--editing`
(hierarchy, reminders, time corrections and notes), `--flows` (two writers, deferred delivery
and batches), `--timer`, `--planner` or `--menus` (reorder only projects and tags owned by the
test). `--domains` skips a future occurrence before deleting the test series. Also available:
`--workspace` (boards, sections and the test project’s sessions), `--archive-tree`,
`--calendar`, `--metrics`, `--extras`, `--folders`, `--backlog`. Add `--web <checkout>` to
write cycles, including `--write` and `--write-tasks`, for independent verification. If
results disagree, successful cleanup does not make the scenario pass. Keep shared settings
intact. Reorder boards only if all boards belong to the test.

Run sequentially on a dedicated account. `--web <checkout>` only reads;
`--web-roundtrip <checkout>` additionally verifies [the reverse direction](cloud-browser.md).

## Candidate 1.0.0-rc.1 `cd684502`

Original audit seq 2879. After `VALIDATE_2_NETWORK` a repeat of `--queries` yielded 48
positive queries. `--domains` confirmed three additional entries, audit seq 2904. Two
`--write` runs were halted prior to writing upon reading the marker. Successful note cycle
confirmed `get_note` (total 52/52). In `--collections`, operations 2908–2930 were verified.
Then `--write-tasks` failed with `LIVE_FAILED WRITE` before reaching the first `LIVE_OK`. An
empty local queue alone does not rule out a write; verify the journal first. A separate
`--audit-cleanup` confirmed seq 2930 and control entities: after collections, the server did
not accept new operations. Only after this verification and confirmation of an empty queue of
the allocated device was a new task cycle initiated. The cycle is complete; also passed
`--editing`, `--planner`, and `--backlog`, audit seq 3009. Successful runs: `--timer`,
`--flows`, `--habits`, and `--archive-tree` (after network failure during first marker read).
`--mcp-completion` stopped at `DOMAIN_sync_status_NETWORK` before the first confirmation.
After that failure, `--audit-cleanup` confirmed the expected seq 3064 and the dedicated
device’s queue was empty. The continuation started with `--mcp-completion`. Both
`--mcp-completion` cycles are complete, audit 3091. Menus, workspace, metrics, additional
operations, and folders passed, audit 3172. `--calendar` and continuous `--calendar-edges`
were verified (eight instances over three cycles), `CONTROL_AND_SETTINGS_JOURNAL_OK 3252`.
First `--web-roundtrip` RC ended with `SP_WEB_post`: renaming was rejected, test task was
deleted, independent audit confirmed 3254. Second FAIL: HTTP 200, audit 3256. Third FAIL:
single ACK with matching opId, `accepted=false`, `CONFLICT_CONCURRENT`, 20 web clock
components, audit 3258. ACK codes are unknown for the first two failures. On the pinned
`packages/sync-core/src/vector-clock.ts`, synthetic checks of `limitVectorClockSize` and
`compareVectorClocks` showed: adding a new writer to 19 positive components results in
GREATER_THAN, to 20 results in CONCURRENT; incrementing an existing component at 20 results in
GREATER_THAN. This reproduces the mechanism, not a successful E2E-03 pass. Journal
verification: 2876 — 19 writers, 2877–2879 — 20, 3257–3258 — 20. When 20 positive components
exist, a new Web client adding its own component to a clock of length 20 cannot preserve all
previous entries. For production use, retain the client profile and storage. Upon
`CONFLICT_CONCURRENT`, verify the journal and state before attempting a new operation. Do not
copy the ID of the active device and do not clear history. MCP rejects with `CLOCK` if its own
entry would require more than 20 components.

**E2E-03, returning Web client: PASS.** In a separate copy of the lab a one-time fixture
verified history at 2876–2879 and confirmed that the same Web client made no later writes
before task creation at seq 3259.
Before SP started, `seedBeforeBoot` restored only that retired test client’s ID via
`pf/main/__client_id_`. The official SP client generated the clock and both operations. Before
POST the harness checked the writer, preservation of all creation counters and the increment
of the writer’s own counter. MCP confirmed the rename and 60 000 ms. Results:
`LIVE_WEB_ROUNDTRIP_OK`, targeted cleanup and `CONTROL_AND_SETTINGS_JOURNAL_OK 3262`. This was
a one-time fixture: after 3260 the check for no subsequent activity can no longer pass. The
three failures with a new client still stand.
