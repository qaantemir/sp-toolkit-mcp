# Incoming `[Task Shared] batchUpdateForProject`

[Русский](../../ru/research/project-batch.md) · [Documentation](../README.md)

Partial replay in [`src/project-batch.ts`](../../../src/project-batch.ts). Verified against [SP
20.4.0,
`6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8),
schema 4. **Even text edits can reorder project tasks**: without `reorder` SP uses the order
of enumeration of `task.entities`, not `task.ids` or `project.taskIds`.

## Journal Contract

[Creator](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L557-L572)
sets `isPersistent: true`, `PROJECT / BATCH`, `entityId = projectId`. The list of tasks is not
included in metadata.
[Capture](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L262-L346)
takes `type` and `meta`, adds `entityIds: [projectId]` and
[`entityChanges: []`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-capture.service.ts#L239-L262).
The server [collapses one
ID](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L695-L706)
and [drops the array upon
delivery](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-download.service.ts#L75-L85).
The handler verifies both fields against the decrypted `projectId`. Example body:

```json
{
  "actionPayload": {
    "projectId": "p",
    "operations": [
      { "type": "create", "tempId": "temp-1", "data": { "title": "New" } },
      { "type": "update", "taskId": "a", "updates": { "notes": "" } },
      { "type": "reorder", "taskIds": ["temp-1", "a"] }
    ],
    "createdTaskIds": { "temp-1": "b" },
    "createdTaskTimestamp": 1752124200000
  },
  "entityChanges": []
}
```

For a project with a single root `a`, the order will be `["b", "a"]`. [Plugin
bridge](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/plugin-bridge.service.ts#L1302-L1359)
pre-forms the ID and time map, then sends individual actions in batches of [50
lines](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/core/operation-log.const.ts#L173-L179).
The map is shared across all parts. MCP accepts only self-contained segments of 1–50 lines
with an exact map of their `create` (without `create` — `{}`). Atomicity between parts is not
guaranteed.

## Boundaries and Result Verification

An active project must have both lists, with `backlogTaskIds` empty. Indexes and relationships
must be valid. Complete tag orders, including TODAY, must not reference missing tasks. Before
calling the
[meta-reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-batch-update.reducer.ts#L40-L370),
validate every row in the [plugin
format](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/plugin-api/src/types.ts#L1106-L1157):

- `update` — one non-empty edit on an existing active task of this project: a non-empty title
  after `trim`, a `notes` line, a non-negative integer `timeEstimate` only for the root
  without children. The text is stored literally. `modified` remains unchanged.
- `create` — open task with a title, optional `notes`, `timeEstimate`, `isDone: false`. Both
  archives are required to avoid collisions; unique pairs `temp-…` or `temp_…` → permanent ID
  and positive integer `createdTaskTimestamp`. Without them, SP may call `nanoid()` or
  `Date.now()`. Created roots go up to their children; the `parentId` of a child is a
  temporary ID of an already created root in this action. New family estimates are zero: the
  batch does not recalculate the total estimate. Both sides of the relationship, child order,
  [defaults](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task.model.ts#L244-L256),
  and creation time from the body, not `op.timestamp`, are verified.
- `reorder` — no more than one; full reordering of all final roots after substitution of
  temporary IDs. Local limit — 1000 IDs. Absence of `reorder` is acceptable. Rebinding,
  deletion, changes to `isDone`, edits to `subTaskIds`, unknown fields, and references block
  the entire transition.

[Consistency check of
SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/validate-and-fix-data-consistency-after-batch-update.ts#L56-L355)
walks through **all** tasks and tags, can edit parents and remove orphans in other projects.
MCP independently computes full `tasks` and `projects`, runs original reducers on copies, and
verifies the entire root, including `tag`, `section`, Planner, archives, and unknown fields.
Any extra change, omission, or exclusion results in a `REDUCER` without partial state
delivery. Final relationships are re-verified.

[Converter](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/operation-converter.util.ts#L403-L416)
restores `meta.isRemote: true`. [Local
effects](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/local-actions.token.ts#L12-L38)
do not receive individual actions from the remote package. There is no handler for this event
in the [archive
handler](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L53-L67).
[Sections](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/section-shared.reducer.ts#L377-L390)
do not treat `delete` within the batch as a standalone deletion. Use separate native SP
actions for deletion and status change.

## Local evidence

- [`test/project-batch.test.ts`](../../../test/project-batch.test.ts): 10 tests, including mixed
  action through `apply`, boundary 50, rejections and result substitution.
- In Node via esbuild without file writing, the following modules are built from checkout:
  `TaskSharedActions`, `convertOpToAction`, `sectionSharedMetaReducer`,
  `taskBatchUpdateMetaReducer` and reducers for tasks, projects, tags, sections, and Planner.
  In 160 synthetic cases, the full state matched exactly: 1–5 roots, edit of each root and
  child, with and without a new family, with and without explicit reordering, both forms of
  `entityIds`.
- Six direct probes of `vendor/reducers.js` confirmed the causes of rejections: `update`
  duplicates the backlog in the main list; partial `reorder` discards a foreign ID and appends
  missing entries; an unknown target does not cancel the previous edit; `isDone: true` does
  not set `doneOn`; after `delete` the ID remains in the project section; when editing text
  from TODAY, a foreign outdated ID is removed.

Checked reducers. To confirm exchange with an independent client, additional SP plugin
journal, verification after cold start, and concurrent edits are still required.
