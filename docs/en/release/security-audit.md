# Section 10. Independent security review of supersync-mcp

[Русский](../../ru/release/security-audit.md) · [Documentation](../README.md)

This is a history of checks across multiple versions. Comments and line numbers refer to the
specified state slices; recheck results are given below. For the current build, see [public
report](public-release-readiness.md).

Static state slice of the work tree alpha.3, including uncommitted files. Without test
execution, live, secret reading, and synchronization data retrieval. Severity reflects
consequences and required conditions. Conclusions pertain to the code, not the actual account
configuration.

## 10.1 — High · TLS verification does not apply to two live-script requests

In [registry recovery](../../../scripts/live.mjs#L50-L59) and [cleanup
auditing](../../../scripts/live.mjs#L173-L182), the parent process itself sends the Bearer token.
[Configuration verification](../../../scripts/live.mjs#L96-L133) records the origin but does not
reject disabled certificate validation in the Node environment. [Forced TLS
verification](../../../scripts/mcp.mjs#L16-L28) operates only in the child MCP. Therefore,
successful marker reading does not prove the security of subsequent direct GET requests.

If the parent process is misconfigured, intercepted traffic could expose the full test account
token. E2EE protects operation contents, not the Bearer token. Code inspection alone cannot
establish whether a leak occurred.

**Fix:** Before opening the credentials file, reject insecure TLS configuration in the parent,
as in [the browser test harness](../../../scripts/cloud-browser.mjs#L42-L44). Verify offline mode
for both modes: rejection on configuration before reading the file, MCP startup, and network
access.

## 10.2 — Medium · Response limits do not restrict resources of the entire request

[Page reading](../../../src/client.ts#L36-L54) is limited to 64 MiB, but
[replay](../../../src/client.ts#L346-L366) allows up to 200 pages and accumulates state and
identifiers. This amounts to up to 12.5 GiB of input data per pass, not a peak memory
estimate. [Stdio queue](../../../src/server.ts#L49-L69) serializes calls without limiting the
number of pending requests. A long replay delays other commands; with a large journal, the
process may stall due to memory exhaustion. The risk is [already documented](../security.md).

**Fix:** Limit total bytes and passage time, number of pending calls. On synthetic pages,
verify controlled rejection without partial cursor publication and without removing
unconfirmed entry.

## 10.3 — Low · Recovery diagnostics outputs synchronization data to stderr

[Inspection branch](../../../scripts/live.mjs#L194-L204) checks the test title template, then
prints it along with the rule and task ID without terminal verification. Unlike [TTY name
output](../../../scripts/live.mjs#L290-L291), these details will also appear in the redirected
log. This is synthetic data and does not constitute evidence of key or token leakage.

**Fix:** keep status and number of matches in stderr; show manual recovery data only in
explicitly selected interactive mode. Verify capture of both threads on synthetic values.

## Verified safeguards

| Scope | Code observation |
|---|---|
| Isolation | [Live-entry](../../../scripts/live.mjs#L96-L154) checks Git, file descriptor, owner, mode, origin, and marker. [Before write](../../../scripts/live.mjs#L324-L390) the flag and original data composition are checked separately. The marker alone does not confirm the owner's identity. |
| Permissions | [Configuration](../../../src/client.ts#L250-L266), [registration and calls](../../../src/server.ts#L50-L95), [initial delivery](../../../src/client.ts#L574-L607) and [retry](../../../src/client.ts#L780-L790) contain checks outside annotations. [Exclusive writer](../architecture.md#adr-exclusive-writer-for-cascades) — operator's promise, not server blocking. |
| Queue and files | [SQLite opens only for writing](../../../src/client.ts#L573). [Path, owner, permissions, links, and sidecar files](../../../src/outbox.ts#L32-L110) are verified upon opening. [Binding and conditional changes](../../../src/outbox.ts#L113-L181) protect against slot mixing and deletion of changed entries. Recovery of the old DB copy and processes of the same UID are outside this guarantee. |
| Network and Secrets | Runtime [limits HTTP to loopback](../../../src/client.ts#L268-L282), rejects redirects for [diagnostics](../../../src/client.ts#L57-L74), [GET](../../../src/client.ts#L317-L333) and [POST](../../../src/client.ts#L815-L828). [MCP errors](../../../src/server.ts#L23-L39) are filtered. The operator must trust the selected HTTPS origin: it is provided with a token. |
| E2EE | The [incoming payload](../../../src/client.ts#L415-L420) is decrypted before replay. Failure stops processing. The [outgoing payload](../../../src/client.ts#L663-L676), [timer and queue](../../../src/outbox.ts#L132-L158) are encrypted. This verifies library integration, not the underlying cryptography or cloud compatibility. |

## Rechecking fixes and dependencies

Above — original comments prior to edits. Current status:

- **10.1 High — closed.** [General parent process
  verification](../../../scripts/live.mjs#L10-L13) completes the process with code 1 and
  `LIVE_TLS_REQUIRED` until Git, configuration reading, and mode selection. It covers both
  direct GET requests. `npm test -- test/live-guard.test.ts` — **3/3 passed**.
  [Test](../../../test/live-guard.test.ts#L5-L14) starts the process from `/` with an isolated
  environment and checks the exit code, presence of a message in stderr, and empty stdout. The
  output for `--audit-cleanup` and `--recover-domains` is based on the common entry point:
  these flags are not present in parameterization.
- **10.3 Low — closed by code.** [Inspection](../../../scripts/live.mjs#L197-L208) outputs only
  the label, `seq`, and the number of matches. The title and ID are used within the filter.
  TLS test completes before this branch, so it does not verify successful inspection output.
  Offline verification of both streams on synthetic data is useful for regression testing.
- **10.2 Medium — open**, not re-evaluated.

### 10.4 — Low · Development dependency esbuild

Developer re-check: after updating to 0.28.1, a full `npm audit --strict-ssl=true` did not
find any known vulnerabilities.

`NODE_TLS_REJECT_UNAUTHORIZED=1 npm audit --strict-ssl=true` — exit 1, one Low finding:
[GHSA-g7r4-m6w7-qqqr](https://github.com/advisories/GHSA-g7r4-m6w7-qqqr), arbitrary file reads
via the esbuild development server on Windows. [Pinned development version
0.27.7](../../../package-lock.json#L1873-L1877). The [standard build](../../../package.json#L24)
does not start that server. Update esbuild to a compatible fixed version, then repeat the
build and audit.

`NODE_TLS_REJECT_UNAUTHORIZED=1 npm audit --strict-ssl=true --omit=dev` exited 0 with no known
vulnerabilities in production dependencies. No dependencies changed. No live tests were run or
secrets read.

## Independent Verification 1.0.0-beta.1

### 10.2 Medium — partially closed

**Call queue — closed.** [Server](../../../src/server.ts#L69-L77) allows up to 64 concurrent and
pending calls in total; thereafter it responds with `BUSY` until queued. [Counter is released
in finally](../../../src/server.ts#L164-L168). [Saturation
test](../../../test/replay-budget.test.ts#L14-L33) confirms rejection without unnecessary
requests and resumes operation after errors.

**Replay — remains Medium for the overall budget of a single call.**
[Reading](../../../src/client.ts#L37-L51) accounts for bytes before JSON parsing. [Per
iteration](../../../src/client.ts#L368-L374), 256 MiB, 200 pages, and 180 seconds are allocated,
with 64 MiB per page. During [REPAIR](../../../src/client.ts#L383-L389) and [queue
verification](../../../src/client.ts#L518-L522), the nested `replay()` creates a new budget and
deadline. A single `pull` may consume nearly two budgets while other calls wait. Time between
operations checking does not interrupt the current GET or reducer. This is not infinite
recursion: a re-run proceeds without `previous`.

Send remaining bytes and original deadline during internal retry; limit GET timeout by
remaining time. [Byte test](../../../test/replay-budget.test.ts#L7-L12) checks `readPage`, but
does not cover transition through REPAIR. A scenario is needed with exhausted overall budget
during re-read and verification of cursor and queue integrity.

### Other changes

| Scope | Result |
|---|---|
| Profiles | [Groups](../../../src/profiles.ts#L36-L49) are verified using their own keys. [List and direct call](../../../src/server.ts#L68-L79) are filtered, [entry authorization](../../../src/client.ts#L591) takes into account the original command during replay. [Restart tests](../../../test/profiles.test.ts#L74-L107) cover the prepared and sent entry. A profile restricts commands, not fields of related entities. |
| Diagnosis | [CLI](../../../src/cli.ts) outputs a fixed summary and allowed error codes. [MCP](../../../src/diagnostics.ts#L68-L96) limits the number of recovery points, verifies order and seq, and returns a metadata projection. [Transport](../../../src/client.ts#L59-L76) uses fixed routes and response limits. |
| Migration | SQLite version check [version check](../../../src/outbox.ts#L100-L106) precedes table creation. [Rejection on unknown version](../../../test/outbox.test.ts#L76) has been verified. SHA-256 hash of beta.1 archive matches the [migration report](upgrade-test.md). The transition from installed alpha.3 and rollback was not triggered again. |
| TODAY | [Replay](../../../src/today.ts#L109-L138) checks identifiers, links and the full reducer result. [Preparation](../../../src/today.ts#L140-L172) checks the task being moved and its anchor, including the marker, sections and logical day. [Negative tests](../../../test/today.test.ts#L147-L252) passed. |

**Local tests:** Initially 5 rejections `CONFIG` out of 35. With
`NODE_TLS_REJECT_UNAUTHORIZED=1` — **35/35**, 7 files: `replay-budget`, `profiles`, `cli`,
`devices`, `outbox`, `today`, `public-api`. Run via local Vitest without rebuild; CLI tests
used existing `dist`. Live was not started.

### Secret scan — counts only

| Scope | Matches | Of which have substitution markers in documentation | Others |
|---|---:|---:|---:|
| Git: commit messages and unique blobs of all available refs | 2 | 2 | 0 |
| tgz beta.1 | 0 | 0 | 0 |
| Four previous tgz totals | 0 | 0 | 0 |

Searched for signatures of private keys, tokens, JWT, Bearer, URLs containing credentials and
literal assignments. Authentication files and `.env*` were excluded by filename before
inspecting contents. No values were printed. Classification was automatic. The search did not
cover unreachable Git objects or arbitrary secret formats.

### 10.2 Medium — resolved after the beta.1 recheck

Both retry branches — [REPAIR](../../../src/client.ts#L383-L388) and [queue
verification](../../../src/client.ts#L517-L521) — transmit the same [replay
budget](../../../src/client.ts#L343-L374). Internal restart no longer resets the remaining 256
MiB, the page counter of 200 pages, and the total duration of 180 s. The queue limit has been
reconfirmed.

The [REPAIR regression test](../../../test/recovery.test.ts#L112-L134) simulates two requests of
100 s each. The second triggers `PAGE_LIMIT`, no POST occurs and the next read succeeds. Code
review checked propagation of remaining bytes and pages through both branches.
`NODE_TLS_REJECT_UNAUTHORIZED=1 node_modules/.bin/vitest run test/recovery.test.ts test/replay-budget.test.ts`
— **41/41**, no live access.

Remaining limit: the [180 s budget is checked between pages and
operations](../security.md#replay-limits), not enforced as a hard deadline on a call. A
[GET](../../../src/client.ts#L320-L325) already in progress keeps its 30 s timeout. A running
reducer is not interrupted.

## Confirmation of seven cascades · independent verification beta.1

Verified: `delete_task`, `batch_delete_tasks`, `archive_task`, `delete_project`, `delete_tag`,
`delete_menu_folder`, `delete_recurrence`. No bypass of confirmation for new operations
detected in the verified MCP paths. For the test assistant, incomplete preview verification
was identified.

### 10.6 — Timer restart after recovery

Independent static audit identified High: client timestamps comparison did not protect old
sessions from clock skew. Medium: lost response was diagnosed as disconnection, and
disconnection prevented orphaned writes. In `f3eea774` for the same task, the position of the
positive delta of this device is considered, and if no proof of position is available, a
conservative rejection is used. CLI verifies the receipt of a pending stop signal. Independent
re-verification did not detect remaining double-write blockers during sequential recovery.
Concurrent operation with two copies of the local database has not been verified. [Test
harness](upgrade-test.md) and recovery [limitations](upgrade.md).

### 10.5 Low — `callOwned` takes a conflicting plan

Fixed after review: assistant verifies both positions, target, batch order, uniqueness of ID,
and dates. Five rejection checks have been added before the second call in
`test/confirmation.test.ts`. Independent re-verification still remains pending.

[Assistant](../../../scripts/mcp.mjs#L6-L17) performs verification of the external `seq`, command
name, status, number of elements, and registry membership for each ID. It does not verify
`data.expectedSeq` against the request and does not require the presence of the requested
target. For a batch, it does not check that the complete ordered list matches `items`.

**Offline replay performed:** the synthetic client returned a preview with a different ID from
the same registry and mismatched internal `expectedSeq`. The assistant made a second call. It
stopped after the first call upon encountering an ID outside the registry with `PLAN_SCOPE`.
The server and network were not involved in the experiment. This is a gap in the independent
test harness verification, not evidence of foreign data deletion: [server verifies original
arguments](../../../src/confirmation.ts#L24-L29).

Until the second call, verify both positions: for individual commands — the first ID against
`args.id`, for a batch — the entire list in order, without duplicates. Preserve verification
of membership for all additional IDs and separately verify session dates when present. Add
negative tests requiring exactly one call. This is especially important for [recovery of
multiple entities](../../../scripts/live.mjs#L428-L439); [Web
cleanup](../../../scripts/live.mjs#L472-L485) passes a single-element registry.

### Plan, permissions and queue

- **Binding.** [Plan](../../../src/confirmation.ts#L12-L41) is one-to-one per server instance.
  The following are verified: UUID, command, journal root, current `expectedSeq`, deep
  equality of original parameters including array order, and monotonic timestamp within 120 s.
  `dryRun` and `confirmationId` are excluded from comparison. The result composition is not
  preserved separately: binding relies on journal immutability at the same root and position
  and on re-simulation. This is not server-side locking and not human consent proof.
- **Single-shot.** [Serialization and check](../../../src/server.ts#L74-L115) occurs before
  execution. A trial reaching the execution check consumes the plan even in case of mismatch;
  a new valid preview replaces the previous one. Schema or read errors before `plans.check` do
  not consume the plan. To clarify `children` or `sessionDays`, a new preview with final
  parameters ([check](../../../src/commands.ts#L554-L580)) is required.
- **Permissions.** The profile, write mode, and destructive operations are verified before
  plan issuance. [First delivery](../../../src/client.ts#L659-L666) and
  [retry](../../../src/client.ts#L785-L814) require an exclusive writer for the corresponding
  [action types](../../../src/client.ts#L106-L113). Viewing does not grant this permission. A
  batch performs individual deletions with position verification before each step; a [partial
  result](../../../src/flows.ts#L336-L389) does not imply rollback.
- **Queue.** `confirmationId` is removed before intent formation. A [single
  command](../../../src/commands.ts#L801-L819) with an occupied slot passes through [exact intent
  comparison](../../../src/client.ts#L971-L978); `dryRun:true` does not match the stored
  delivery. A [batch](../../../src/flows.ts#L257-L260) is blocked when a slot is occupied.
  [Verification by `operationId`](../../../src/flows.ts#L239-L243) continues the stored intent
  without generating a new plan, rechecking permissions and entry validity. The plan
  expiration does not limit recovery of an already queued operation.

**Checks:**
`NODE_TLS_REJECT_UNAUTHORIZED=1 node_modules/.bin/vitest run test/{confirmation,permissions,profiles,recovery,command-contracts,public-api}.test.ts`
— **63/63**. [Plan tests](../../../test/confirmation.test.ts#L8-L39) verify seven names on a
common synthetic form; this is not seven end-to-end scenarios involving stdio. Live and
laboratory E2E tests were not run, secret files were not read.
## 10.7 · Independent Static Audit `9f0ba345`

In verified sections of the queue, cascades, and High/Critical packages, no discrepancies were
found. Seven archive files have been verified against local copies. Low: late changes to name
or visibility might have been rejected after concurrent menu editing. Regression test replayed
the `CLOCK` prior to the change. In commit `01fb9245`, state and clock are compared under two
orders, and rejections during concurrent renaming and project creation omission are separately
verified. Git history verification in this iteration is blocked by environment protection.
This is not an RC audit nor an independent revalidation of a new build.

## 28.12.2026 · Independent verification before RC

Two separate static copy reviews of beta `427c6512` against local alpha.2 with new files.
SHA-256 hash of the file list
`d86aacbe5fb7c28e57d4445357ed9e416bf20ccd49fa3fd235a65cf3970db269`. No High/Critical issues
detected in verified paths. This is not a full Git history verification and does not prove the
absence of all defects.

### Standards

- Medium: `createServer` saved a mutable reference to the environment for diagnostics. In the
  test, after changing the URL and token, `list_devices` accessed the second account at the
  cursor of the first. For RC, parameters are copied when creating the server.
  `test/account-binding.test.ts` failed on URL and header before the fix, passed along with
  device checks, permissions, and profiles (24/24). The reviewer confirmed the fix in
  `src/server.ts` SHA-256 `563a91b6b08e4c38ebcdc9b5aa82012feb1d286198f80dda04d2b37a01ad94df`.
- Low: Fixed instruction for `delete_project` in [security.md](../security.md): exact
  `sessionDates` for active sessions is required even during dryRun.
- Notes on maintenance: cascade branching and flow repetition, size of `connect`, different
  cascade classifiers for MCP and transport. No evidence found that these features violate
  rights themselves.

### Spec

- Medium: check for denials based on own discovery would not incorrectly detect an open tool.
  `scripts/g8-safety.mjs` now compares names against separate lists of profiles and modes from
  `docs/en/tool-matrix.md`, tracks all 12 sizes and requires exactly 873 rejections.
- Medium: original results referred to `999353d5`. The reviewer independently verified SHA-256
  `427c6512`, all seven files from a clean installation, and reran the check on 12 catalogs
  and 873 denials. Both comments are closed.

For local candidate `cd684502`, 12 catalogs and 873 denials via stdio were verified on a clean
installation. `npm audit` beta: 0 known vulnerabilities.

## 29.12.2026 · local 1.0.0

`npm audit --omit=dev` with TLS: 0 known vulnerabilities. The archive contained exactly seven
regular files, all identical to a clean installation. No private key signatures, JWTs or UUIDs
of cloud markers or test tasks were found. Executables match the RC except for the version.
The available Git ref still pointed to alpha.2. The earlier audit of all available refs above
supplied the historical evidence. A repeat was blocked and does not count as a new scan. For
[row 720](g8-assessment.md) we separately checked the installed RC’s numeric projections. No
secret disclosure or permission bypass was found. The [public
repository](public-release-readiness.md) has a separate history review.
