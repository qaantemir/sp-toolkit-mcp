# Входящие LWW · SP 20.4.0, схема 4

[English](../../en/research/lww.md) · [Документация](../README.md)

Сверено с `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`.
[createLWWUpdateOp](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/lww-update-op.util.ts#L41-L132)
передаёт уже выбранного победителя: `[ENTITY] LWW Update`, `UPD`,
`actionPayload.id`, `entityChanges: []`, `lwwUpdateMode`.
[Конвертер](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/operation-converter.util.ts#L344-L429)
восстанавливает `clearedFields` у `patch`, сохраняет собственный `type` счётчика
и ставит `isRemote`: [эффект записи](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L128-L142)
не записывает действие повторно.

[Meta-reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/lww-update.meta-reducer.ts#L1052-L1104)
применяет `updateOne` для `patch`, `setOne` для `replace` и ставит локальный `modified`.
Для [существующей заметки](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/lww-update.meta-reducer.ts#L477-L545)
перенос добавляет ID в конец `noteIds` нового проекта. Закрепление добавляет ID
в начало `todayOrder`, повторная правка закреплённой заметки сохраняет позицию.
При [смене тегов задачи](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/lww-update.meta-reducer.ts#L121-L193)
новые теги получают ID в конец `taskIds`, снятые теряют его, общие сохраняют порядок.

## Границы и проверка

[MCP](../../../src/lww.ts) требует совпадения ID до конвертации, существующую запись
`TASK`, `NOTE`, `PROJECT`, `TAG`, `SIMPLE_COUNTER` или `TASK_REPEAT_CFG` и известные
изменения. У задачи можно очистить `priority`, `_hideSubTasksMode` и `doneOn`.
Неизвестный проект заметки блокирует replay даже при доступном
[перенаправлении в Inbox в SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/lww-update.meta-reducer.ts#L915-L929).
Восстановление после удаления и `projectMoveFootprint` не поддерживаются.

- [Unit](../../../test/lww.test.ts): пять заметок в двух проектах, три задачи и три
  тега с разным порядком, неизменность состояния, метаданных и payload, отказы.
- Предыдущий [прогон `--lww`](../../../test/roundtrip.mjs#L425-L465): `LWW_MATCH` на seq 36–44
  для шести типов, `LWW_COLD_MATCH 44`, `MATCH_COLD_STDIO 44`, `LWW_WEB_OK`.
  [Web](../../../scripts/cloud-browser.mjs#L354-L397) сверял срезы с учётом локальных `modified`,
  [новый stdio-процесс](../../../scripts/browser.mjs#L523-L530) — номер seq. Победители
  созданы явно; выбор победителя при гонке и сложный порядок в Web этим не проверены.
- Исправлено расхождение: `SIMPLE_COUNTER` принимал через LWW дату `0999-12-31`,
  название с пробелами по краям или длиной 501 символ. После каждого такого патча
  [проверка счётчика](../../../src/habits.ts#L34-L40) блокирует `setHabit` с `UNSUPPORTED`.
  [Нижняя граница SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/simple-counter/local-rest-api-simple-counter-routes.service.ts#L31-L34)
  для записи через локальный REST API — `1000-01-01`.
- Теперь `habitWinner` использует общую схему счётчика. Повторный Web дошёл до
  `LWW_COLD_MATCH 45`, `MATCH_COLD_STDIO 45`, `LWW_WEB_OK`: десятая операция
  заменила счётчик без поля `type`, исходный тип сохранился у обоих получателей.
