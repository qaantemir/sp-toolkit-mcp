# Removal of Multiple Tags · Super Productivity 20.4.0

[Русский](../../ru/research/tag-delete.md) · [Documentation](../README.md)

[`deleteTags`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.actions.ts#L31-L70)
writes `TAG / DEL`, `entityId = ids[0]`, `entityIds = ids`, `actionPayload: {ids}`,
`entityChanges: []`. Unlike a single action, there is no `tagDeleteWins`.
[Capture](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L262-L346)
preserves the order of identifiers. For a single target, GET may omit the array.

[Tag
reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.reducer.ts#L351-L353)
removes entries, [menu
tree](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/menu-tree/store/menu-tree.reducer.ts#L62-L110)
preserves folders. For linked tags, the
[meta-reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/tag-shared.reducer.ts#L363-L377)
may affect tasks, rules, providers, and time, while the [archive
handler](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L437-L456)
modifies both archive groups and sessions. Therefore, [replay](../../../src/tags.ts) allows only
plain empty tags without external references and verifies the entire root.
[Tests](../../../test/tags.test.ts) check nested folder, composition substitution failure,
foreign marker, system, and linked tags. For an entry, a `delete_tag` with exact name,
separate permission, and current cursor is available.
