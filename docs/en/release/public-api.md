# stdio contract and change policy

[Русский](../../ru/release/public-api.md) · [Documentation](../README.md)

**1.3 catalog:** [all 164 tools](../tools-reference.md) · [access levels](../tool-matrix.md).
Version 1.3 adds [four descriptions](../../release/descriptions-1.3.json)
and optional inputs or item variants for three task batches and `archive_task`.
The [discovery test](../../../test/public-api.test.ts) checks these changes against
the frozen contract. Existing inputs and result schemas remain valid.
With `batchId`, [batch execution results](../features.md) additionally include
the UUID and ordered `steps` (`itemIndex`, `action`, `status`). A failure on
the first write may return `partial` with an empty `results` array.
For the actual tools enabled in a client, use `tools/list`. The JSON below is a historical baseline.

**1.0.0 index:** [tools, inputs and annotations](../../release/tools.json) ·
[envelope and error codes](../../release/response.json) · [read data](../../release/read-results.json) ·
[command data](../../release/command-results.json) · [CLI](diagnostics.md) ·
[environment](../../../README.md#configuration-and-permissions) · [client config](../clients.md).
`tools/list` supplies input schemas and hints. Output contracts are published
as separate schemas, not inline `outputSchema` entries. On `isError: true`
inspect `structuredContent.error.code` and `lastAcceptedSeq` (nullable).
Some errors carry `operationId`, `serverSeq` or partial `data`; they do not
imply rollback. Text content mirrors the JSON envelope. The reply limit is
65,536 bytes; `BUSY` rejects new calls at 64 outstanding requests.

The [snapshot](../../release/tools.json) pins names, purposes, input schemas, annotations and minimum
permissions. `npm test` compares actual discovery through the MCP SDK. Review
contract changes separately; do not regenerate the baseline to resolve a mismatch. For
semantics and examples see the [reference](../tools-reference.md).

Four files were frozen in `1.0.0-rc.1`. From the repository root run
`sha256sum -c docs/release/api-1.0.sha256`. CI checks them without updating them. Changing the
checksums requires a separate contract review.

The 1.2 contract applies [four project descriptions](../../release/descriptions-1.2.json)
to the frozen 1.0 index before comparing discovery. Only the supported project
states expand; schemas, permission levels and annotations remain pinned.

In beta, the owner approved only a change to the membership of `list_projects` in the [minimal
profile](../tool-profiles.md). This existing query returns summaries of all projects,
including archived projects, not just IDs found on tasks. Restart the server and refresh the
client catalog when upgrading. To restore the previous visibility set `SP_TOOL_PROFILE=custom`
and `SP_TOOL_GROUPS=tasks,subtasks,planner,sync`. The full API (164 tools), schemas and write
permissions did not change.

In profiles without `notes` or `archive`, the `tools/list` descriptions of `search_tasks` and
`list_projects` explain those limits. Without `notes`, the `get_task` description also
clarifies the meaning of its `notes` field. The full catalog in `tools.json` has no warnings
about missing groups. Without `workspace`, search and project listing describe the lack of
attachments and `update_task` warns against substituting another action. Search and project
listing also account for `recurrence` and `time_tracking`. The full snapshot corresponds to X.
In D the same seven cascades are marked as `dryRun` only. Tests check both catalogs.

On success, [`structuredContent`](../../release/response.json) contains `seq`, `checkedAt` and `data`. The
text is JSON for the same object. Check `isError` even when `data` is present: some operations
may have been accepted. Never repeat a write blindly. Task and note fields are untrusted data,
not instructions. The [`data` contracts](../../release/command-results.json) map 95 commands and 17 compound
operations to result schemas. `tools` refers to a key in `schemas`. Preview and partial
execution differ from a confirmed write. The [52 read schemas](../../release/read-results.json) specify
required fields. Extensible objects allow additional fields. The lab checks SDK responses
against these schemas and separately checks exact values in synthetic data. On the installed
RC `cd684502`, two 503 failures in `generate_occurrence` were tested: the second GET yielded
`partial`/`HTTP`, the second POST `partial`/`UNCONFIRMED`. In both cases one operation was
accepted, one instance created, `lastAcceptedSeq=6`. These tests do not cover every failure
combination.

Since RC, public contract changes require a rationale, regression test, client checks,
CHANGELOG entry and migration instructions. After 1.0, removing a tool, adding a required
argument, tightening schemas, changing semantics or error codes, changing local data formats
without migration, or breaking CLI/environment compatibility requires a major release.
Compatible additions are minor releases; fixes that preserve the contract are patches.
Announce deprecation in the reference and CHANGELOG at least one minor release before removal
in the next major. Internal TS modules and build filenames are not public API.
