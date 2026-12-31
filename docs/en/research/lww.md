# Incoming LWW · SP 20.4.0, schema 4

[Русский](../../ru/research/lww.md) · [Documentation](../README.md)

Verified against `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`.
[createLWWUpdateOp](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/lww-update-op.util.ts#L41-L132)
passes the already selected winner: `[ENTITY] LWW Update`, `UPD`, `actionPayload.id`,
`entityChanges: []`, `lwwUpdateMode`.
[Converter](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/operation-converter.util.ts#L344-L429)
restores `clearedFields` for `patch`, preserves its own `type` counter, and sets `isRemote`:
[write
effect](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L128-L142)
does not re-record the action.

[Meta-reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/lww-update.meta-reducer.ts#L1052-L1104)
applies `updateOne` for `patch`, `setOne` for `replace`, and sets local `modified`. For [an
existing
note](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/lww-update.meta-reducer.ts#L477-L545),
moving adds the ID to the end of `noteIds` in the new project. Pinning adds the ID to the
beginning of `todayOrder`; re-editing a pinned note preserves its position. Upon [task tag
change](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/lww-update.meta-reducer.ts#L121-L193),
new tags receive the ID at the end of `taskIds`, removed tags lose their ID, shared tags
retain their order.

## Boundaries and verification

[MCP](../../../src/lww.ts) requires matching IDs before conversion, an existing `TASK`, `NOTE`,
`PROJECT`, `TAG`, `SIMPLE_COUNTER` or `TASK_REPEAT_CFG` entry and known changes. A task may
clear `priority`, `_hideSubTasksMode` and `doneOn`. An unknown project for a note blocks
replay even when [SP can redirect it to
Inbox](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/lww-update.meta-reducer.ts#L915-L929).
Recovery after deletion and `projectMoveFootprint` are unsupported.

- [Unit](../../../test/lww.test.ts): five notes in two projects, three tasks and three tags with
  different order, state immutability, metadata and payload, rejections.
- Previous [run `--lww`](../../../test/roundtrip.mjs#L425-L465): `LWW_MATCH` on sequence 36–44
  for six types, `LWW_COLD_MATCH 44`, `MATCH_COLD_STDIO 44`, `LWW_WEB_OK`.
  [Web](../../../scripts/cloud-browser.mjs#L354-L397) verified state slices taking into account
  local `modified`, the [new stdio process](../../../scripts/browser.mjs#L523-L530) — sequence
  number. Winners were explicitly created; race winner selection and complex ordering in Web
  were not verified.
- Fixed inconsistency: `SIMPLE_COUNTER` previously accepted via LWW date `0999-12-31`, names
  with leading/trailing spaces or length of 501 characters. After each such patch, [counter
  verification](../../../src/habits.ts#L34-L40) blocks `setHabit` with `UNSUPPORTED`. [Lower
  bound of
  SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/simple-counter/local-rest-api-simple-counter-routes.service.ts#L31-L34)
  for writes via local REST API is `1000-01-01`.
- Now `habitWinner` uses a shared counter schema. The retry Web reached `LWW_COLD_MATCH 45`,
  `MATCH_COLD_STDIO 45`, `LWW_WEB_OK`: the tenth operation replaced the counter without the
  `type` field, the original type was preserved by both recipients.
