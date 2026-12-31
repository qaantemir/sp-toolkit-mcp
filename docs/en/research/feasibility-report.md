# Feasibility: transport is separable, replay depends on the application

[Русский](../../ru/research/feasibility-report.md) · [Documentation](../README.md)

Historical PoC analysis. Alpha.1 update: rechecking HEAD yielded the same SHA. The
[architecture](../architecture.md) describes the current Node host for nine meta-reducers,
including NgRx at runtime. The verified scenario disproved the earlier assumption that Node
could not replay addTask. Full SP replay remains unproven. See the [feature
matrix](../features.md) for current checks and limits.

Base of all paths: [SP 20.4.0,
6104ba7](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8).
`packages/shared-schema/src/schema-version.ts`: CURRENT = PROJECT_DELETE_WINS = 4. Verified
directories: `docs/sync-and-op-log`,
`packages/{sync-core,sync-providers,shared-schema,super-sync-server}`. [API
reference](https://super-productivity.com/docs/reference/api/) is available (200); for wire
contracts, the base is the [schemas](../../../vendor/supersync-http-contract.ts) and
`packages/super-sync-server/src/sync/sync.routes*.ts`, not the local API description. Verified
READMEs: [daxrpm](https://github.com/daxrpm/superproductivity-mcp-offline) reads the Nextcloud
file, [b0x42](https://github.com/b0x42/Super-Productivity-MCP) uses a bridge,
[mrswer](https://github.com/mrswer/super-productivity-rest-mcp) and [Go
bridge](https://github.com/CameronBrooks11/super-productivity-local-gobridge) wrap Local REST.
Their functionality has not been tested.

## Contract

`packages/sync-providers/src/super-sync/super-sync.model.ts` defines the cloud
`https://sync.super-productivity.com`. In `super-sync.ts` the client sends Authorization:
Bearer JWT. The user obtains it separately (passkey/magic link, `src/api.ts` server); PoC does
not log in or update the token. Below the `/api/sync` routes, all use this JWT except WS after
ticket exchange. The client implements only the first line.

|Method and path|Request → response|
|---|---|
|GET /ops|sinceSeq≥0, limit 1–1000 (500), excludeClient?, appVersion? → ops[{serverSeq,receivedAt,op}], latestSeq, hasMore, gapDetected?, snapshotVectorClock?, serverTime?, capabilities?|
|POST /ops|clientId, ops[1..100], lastKnownServerSeq?, requestId? → operation results, latestSeq, possible incoming ops|
|POST /snapshot|state, clientId, reason initial/recovery/migration, vectorClock, schemaVersion, isPayloadEncrypted, opId?, snapshotOpType?, repairBaseServerSeq?, isCleanSlate? → success/seq or error; clean slate requires opId|
|GET /status|→ latestSeq, devicesOnline, snapshotAge?, storageUsedBytes, storageQuotaBytes|
|GET /devices|→ devices[{clientId,lastSeenAt}]|
|GET /restore-points|limit → restorePoints[{serverSeq,timestamp,type,clientId,description?}]|
|GET /restore/:serverSeq|→ snapshot with state and serverSeq, not a regular delta stream|
|POST /ws-ticket|clientId in query → one-time ticket for /ws; notifications do not replace pull|
|DELETE /data|→ success; deletion of data, prohibited|

`POST /api/replace-token` invalidates previous permissions; not required for readers. Capture
and connect are separate access grant processes, not sources of the journal. Cloud: no
secrets. GET /api/sync/ops?sinceSeq=0&limit=1 returned 401, GET /api/server-info returned 404.
This confirms the route and access control, but does not verify the version, quotas,
subscription limits, or successful synchronization.

GET /ops in the original sources is limited to 200 requests/minute; invalid query — 400.
excludeClient excludes its own entries and triggers touchDevice, hence it is not present.
After each page, the cursor is the last applied serverSeq, not latestSeq. 401/403 require
token validation, 429/5xx and timeout result in rejection until manual restart. Automatic
retries are not available. During compaction, the server may start from a more recent snapshot
and return aggregated hours. A gap cannot be considered an empty range. PoC rejects such a
response. To support this, a verified checkpoint is required, its frontier, a new temporary
projection, and atomic replacement only after full replay.

`serverSeq` — delivery order, not causality. The clock is incremented by the client; the
server may truncate components. Conflict resolution is implemented in
`packages/sync-core/src/conflict-resolution.ts`; for concurrent edits, application rules (LWW
per fields, project deletion, order and membership) are also required. The PoC requires clock
dominance and growth of the author's component; the absence of an old component also stops
reading.

## E2EE

`src/app/op-log/sync/operation-encryption.service.ts`: JSON.stringify(payload) →
[encrypt](../../../vendor/encryption.ts), then in reverse decrypt → JSON.parse → metadata
validation. The full state is encrypted as JSON before POST /snapshot. The server puts it in
`[SP_ALL] Load(import) all data`, ALL. Ordinary capture produces
`{actionPayload,entityChanges}` without `type` and `meta` (operation-log.effects.ts). This is
not JSON Patch. The clearedFields fields also have defined semantics.

Base64: salt 16, IV 12, AES-GCM with tag; Argon2id (65536 KiB, 3, 1). No separate version
byte. Legacy PBKDF2/SHA-256 (1000 iterations) without salt prefix: selection by length and
upstream fallback. Keys are cached only in process. Authentication error or invalid JSON →
DECRYPT without output of original data. Legacy is not separately verified. New formats and
old schemas are not declared.

## Reuse

Upstream uses MIT. Retain the [notice](../../../vendor/LICENSE) when redistributing copies and
the extracted test handler. The table assesses source code and does not guarantee that all
packages work in Node.

|Module|Strategy, dependencies|Volume / risk upon update|
|---|---|---|
|sync-core, encryption|Unmodified encryption.ts, encryption/{argon2,legacy,web-crypto,session-cache,decrypt-failure}, sync-logger and web-crypto-error from src. Node WebCrypto, hash-wasm, noble, without Angular|small / medium; repeat oracle and legacy fixtures|
|shared-schema|two supersync-http-*.ts files from src, Zod without Angular; migration not connected|small / medium|
|sync-providers|adapted only GET through fetch; full provider also includes write and host dependencies|small to medium, verify headers and pagination|
|Persistent actions|TypeScript contract extraction, original creators NgRx|medium / high, runtime fields verify fixtures|
|Reducers|one original handler in Node with NgRx and Angular compiler only in test|high / high for the entire application|
|Meta-reducers|A chain of root-store/meta is needed, including cascades for task/project/tag|High / High, cannot be isolated|
|Selectors|Independent projection instead of NgRx; no today/planner|Medium / High for dates, timezone, and order|
|Effects|do not run Angular DI, distinguish already recorded derived operations from local effects|high / high, risk of double application|
|Archive|replay-coordinator requires host dispatch and archiveSideEffects after successful reducers|high / critical, cannot extract full worklog from active tasks only|

`src/app/op-log/sync/verify-decrypted-op-integrity.ts` depends on MODEL_CONFIGS, migrations,
typia validation, and footprint checks. AES-GCM payload protection alone does not bind all
external fields. The key blocker for MVP — there is no proof of equivalence between this
check, root replay, and the archive on the current export.

## Catalog coverage

[132 declarations](operation-catalog.md), not 132 verified transitions. Additionally,
`features/project/project.service.ts` replaces meta upsertTaskRepeatCfg with CRT upon copying;
`op-log/core/action-types.enum.ts` also contains system and dynamic types. Full dictionary
`packages/shared-schema/src/entity-types.ts`: TASK, PROJECT, TAG, NOTE, GLOBAL_CONFIG,
SIMPLE_COUNTER, WORK_CONTEXT, TIME_TRACKING, TASK_REPEAT_CFG, ISSUE_PROVIDER, PLANNER,
MENU_TREE, METRIC, BOARD, SECTION, REMINDER, PLUGIN_USER_DATA, PLUGIN_METADATA, MIGRATION,
RECOVERY, ALL. There is no separate HABIT; equivalence between counter and habit has not been
proven. Archive — including BATCH/ALL, genesis MIGRATION/RECOVERY does not equal network
SYNC_IMPORT. For the remaining rows, there is currently no complete graph of side effects and
tests.
