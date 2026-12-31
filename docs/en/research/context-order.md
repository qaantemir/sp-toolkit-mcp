# Incoming order and context settings · SP 20.4.0, schema 4

[Русский](../../ru/research/context-order.md) · [Documentation](../README.md)

Verified against checkout `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`.
[Module](../../../src/context-order.ts) exports `contextOrderTypes` and `applyContextOrder`.

| Creator | entityType / [opType](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/sync-core/src/operation.types.ts#L5-L10) | actionPayload | entityId |
|---|---|---|---|
| [`[Project] Update Project Order`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.actions.ts#L64-L76) | PROJECT / MOV | `{ids}` | `ids[0]` |
| [`[Tag] Update Tag Order`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.actions.ts#L72-L84) | TAG / MOV | `{ids}` | `ids[0]` |
| [`[Tag] Update Advanced Config`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.actions.ts#L86-L97) | TAG / UPD | `{tagId, sectionKey, data}` | `tagId` |
| [`[Project] Update Project Advanced Cfg`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.actions.ts#L47-L62) | PROJECT / UPD | `{projectId, sectionKey, data}` | `projectId` |

[Snapshot](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L262-L346)
removes `type` and `meta` (including `isBulk` for MOV). The wrapper strictly follows
`{actionPayload, entityChanges: []}` according to the
[extractor](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-capture.service.ts#L239-L262).
`entityIds` must match the targets in the payload **in the same order**, without list padding.
For a single target, including MOV, the absence of the field is permissible: [the server
stores
`[]`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L678-L706),
and [GET omits the
field](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-download.service.ts#L75-L94).
An explicit empty array is not accepted.
[Limits](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/shared-schema/src/supersync-http-contract.ts#L56-L66)
(1–1000 unique IDs up to 255 characters) are checked, `ids` and `entities` consistency,
presence of all targets and task relationships are verified.

## Replay boundaries

- [Tags](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.reducer.ts#L355-L368):
  only `tag.ids` changes. A full reorganization is required, including `TODAY` and system tags
  if present. A single length check in SP is insufficient to prevent ID substitution.
- [Projects](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.reducer.ts#L256-L303):
  Only `project.ids` are changed. The existing `INBOX_PROJECT` comes first; in the full list,
  Inbox may be included or omitted. [Partial
  lists](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.reducer.spec.ts#L19-L81)
  are accepted without Inbox and only when the composition of one group matches exactly:
  visible non-archived → append archived ones, then hidden ones; all non-archived → append
  archived; archived → place all non-archived ones before them. Added groups preserve their
  original order. In the first SP branch, the project is added twice simultaneously — both
  archived and hidden. In case of such intersection, mixed composition, or risk of
  re-inserting Inbox — `REFERENCE`.
- [Project
  settings](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.reducer.ts#L233-L254)
  and [tag
  settings](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.reducer.ts#L370-L387):
  according to the
  [model](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/work-context/work-context.model.ts#L40-L42),
  only `sectionKey: "worklogExportSettings"` is allowed.
  [WorkContextService](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/work-context/work-context.service.ts#L834-L855)
  selects the action based on the active context type. SP [passes export
  settings](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/worklog/worklog-export/worklog-export.component.ts#L228-L235);
  the reducer superficially merges `data` with the previous section, completely replacing
  `cols`. A non-empty set of [model
  fields](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/worklog/worklog.model.ts#L59-L92)
  is permitted: after merging, `cols` (recurrences and `[]` are possible), `groupBy`, and
  `separateTasksBy` are required.
  [Rounding](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/round-time-option.model.ts#L1)
  options `roundWorkTimeTo`, `roundStartTimeTo`, `roundEndTimeTo` — `5M`, `QUARTER`, `HALF`,
  `HOUR`, or `null`; omitting preserves the original value. Absence of `advancedCfg` is
  allowed only for projects. Unknown original fields are preserved; new fields are rejected.

## Effects and check

No additional transitions for these actions were found in the [meta-reducer
registry](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/meta-reducer-registry.ts#L134-L171).
During [bulk
replay](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/bulk-hydration.meta-reducer.ts#L18-L42),
individual actions do not reach Effects. [Backlog
transfer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.effects.ts#L61-L72)
listens to a different `updateProject`, and [TODAY
repair](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.effects.ts#L168-L189)
is guarded against running during sync. Reordering contexts does not change `taskIds` or
`menuTree`: [menu changes have separate
actions](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/menu-tree/menu-tree.service.ts#L175-L181).
No calls to either MOV action were found in this revision’s production UI.

[Tests](../../../test/context-order.test.ts) invoke the module directly. The result of `reduce`
is compared against the expected state of the entire root NgRx; a discrepancy or exception
triggers `REDUCER`. Separately, in Node via esbuild (`write: false`) from the specified
checkout, original creators, `OperationCaptureService`,
[converter](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/operation-converter.util.ts#L403-L430),
bulk/section/project/tag meta-reducers, and reducers for projects, tags, tasks, and menus are
compiled. For 12 synthetic JSON operations (5 project order variants, tag order, 2
single-element MOV, 2 UPD operations of each type), direct application, bulk replay, and MCP
align after slice name matching. The duplication of a hidden archived project is separately
replayed, and MCP rejection is verified. The wrapper is built from the capture and server
normalization code; the full client, Web, and communication with SuperSync were not launched
in this test.
