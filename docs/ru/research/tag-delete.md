# Удаление нескольких тегов · Super Productivity 20.4.0

[English](../../en/research/tag-delete.md) · [Документация](../README.md)

[`deleteTags`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.actions.ts#L31-L70)
пишет `TAG / DEL`, `entityId = ids[0]`, `entityIds = ids`, `actionPayload: {ids}`,
`entityChanges: []`. В отличие от одиночного действия нет `tagDeleteWins`.
[Захват](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L262-L346)
сохраняет порядок идентификаторов. Для одной цели GET может опустить массив.

[Reducer тегов](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.reducer.ts#L351-L353)
убирает записи, [дерево меню](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/menu-tree/store/menu-tree.reducer.ts#L62-L110)
сохраняет папки. У связанных тегов [meta-reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/tag-shared.reducer.ts#L363-L377)
может затронуть задачи, правила, провайдеры и время, а [обработчик архивов](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L437-L456)
меняет обе архивные группы и сессии. Поэтому [replay](../../../src/tags.ts) допускает
только обычные пустые теги без внешних ссылок и проверяет результат всего корня.
[Тесты](../../../test/tags.test.ts) проверяют вложенную папку, отказ подмены состава,
посторонний маркер, системный и связанный тег. Для записи доступен `delete_tag`
с точным названием, отдельным правом и актуальным курсором.
