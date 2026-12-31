# Архивация при непустом `timeTracking` · SP 20.4.0

[English](../../en/research/archive-tracking.md) · [Документация](../README.md)

Сверено с `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`. Уточнение к
[описанию архива](archive-repeat.md): пустой активный срез больше не обязателен.
`archive_task` переносит в `archiveYoung` заведомо исторические дни **всех**
проектов и тегов, включая посторонние. Достаточно одного неоднозначного дня,
чтобы отклонить всю операцию до отправки или остановить входящий replay.

## Что делает SP

- [`moveToArchive`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L204-L215)
  — `TASK/UPD`, ID корня и список ID дерева. В [журнале](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L297-L346)
  остаётся `{actionPayload: {tasks: [...]}, entityChanges: []}`. Ни логического дня,
  ни сессий в payload нет. Обновление `timeTracking` целиком — [локальное действие](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/time-tracking/store/time-tracking.actions.ts#L51-L69).
- [Получатель](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/archive.service.ts#L346-L377)
  читает активный NgRx-срез и вычисляет свой `todayStr()` в момент применения.
  [Сортировка](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/util/sort-data-to-flush.ts#L54-L88)
  оставляет активным только точное совпадение даты, переносит даже будущие дни
  и сохраняет пустые карты контекстов в обоих срезах. Для совпавшего ключа
  `(project|tag, id, date)` присваивается **вся** активная запись `s/e/b/bt`,
  без сложения или дополнения отсутствующих полей.
- `timeSpentOnDay` задачи, `archiveOld` и метки flush от этого перераспределения
  не меняются. Перенос young → old требует отдельного действия. [Восстановление](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L266-L281)
  возвращает только задачи. `get_work_sessions` показывает `tier: "young"`;
  `update_work_session` не редактирует архивные дни. `dryRun` проверяет переход,
  но `affectedIds` перечисляет только задачи.

## Граница безопасного replay

В [MCP](../../../src/archive.ts) дата `D` допустима, если `D + 1 день 00:00 UTC ≤ timestamp − 36 ч`.
Это нижняя граница дня получателя, а не попытка угадать его «сегодня»:

1. Сервер [ограничивает время из будущего](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-upload.service.ts#L106-L127)
   по умолчанию [одной минутой](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/sync.types.ts#L579-L584).
2. [`DateService`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/core/date/date.service.ts#L65-L74)
   вычитает [до 23:59](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/start-of-next-day.util.ts#L60-L86),
   затем берёт местную дату. Крайний западный пояс — UTC−12. Итого 36 ч
   при штатной настройке сервера и синхронизированных часах получателя.
   Задержка доставки может только сдвинуть эту границу вперёд.

Например, при `timestamp = 2026-03-04T12:00Z` проходят дни до 2 марта включительно.
3 марта ещё может быть «сегодня», а будущий день может стать им к моменту доставки.
Для подготовки используется время симуляции; `client.ts` ставит фактический
`timestamp` операции. Replay проверяет его заново, без часов процесса и без `doneOn`.
Пустые карты контекстов не требуют времени. Для датированных записей без допустимого
`timestamp`, неоднозначных дат, пустой активной записи дня или неизвестной структуры
возвращается `UNSUPPORTED`. Если в young уже есть отличающаяся запись того же дня —
`CONFLICT`: SP затёр бы данные. Идентичная запись безопасна.

Граница относится к удалённому применению. При нестандартном допуске дрейфа,
отстающих часах устройства или правках сессий в том же пакете доставка не проверена:
[архивный эффект SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L251-L264)
видит состояние после reducers всего пакета. Кроме того, [локальный SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/archive.service.ts#L228-L307)
может выполнить flush ещё до [dispatch переноса](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task-archive-orchestrator.service.ts#L112-L130).
Для заблокированной исходящей операции можно дождаться, пока все дни станут
историческими, и повторить предпросмотр со свежим `expectedSeq`. Для уже записанной
дельты ожидание ничего не меняет: сверять исходный клиент и следующий полный снимок.

## Проверки

Локально `node_modules/.bin/vitest run --no-cache test/archive.test.ts test/sessions.test.ts`:
18/18. `npm run check` прошёл. В отдельной сверке в памяти Node с оригинальной
`sortTimeTrackingDataToArchiveYoung` указанного SHA совпали активный и молодой
срезы для `todayStr` 3, 4, 5 марта 2026 и 1 января 2030. Для 2 марта SP оставил
день активным; за 1 мс до проверенной границы MCP отклонил переход. При коллизии
`{s:5}` в young и `{e:7}` в active SP оставил только `{e:7}`, MCP вернул `CONFLICT`.

**Web `--archive-tracking`**: на собственном loopback-аккаунте сверены дни
Inbox и Today в active и IndexedDB, права, предпросмотр, архивация, возврат
и холодное чтение (`ARCHIVE_DB_MATCH 6/7`, `MATCH_COLD_STDIO 8`). Отдельно
[в Compose](../security.md#гонка-удаления) приняты обе очередности гонки сессии.
Для архивации всегда нужны D и подтверждение исключительного автора.

Дополнительный сценарий с отдельным проектом и тегом:

1. На одноразовом изолированном loopback-аккаунте взять за основу
   [профиль `--archive-tree`](../../../test/domains.mjs). До архивации записать через
   `update_work_session` свои сессии недельной давности в отдельные проект и тег,
   не связанные с деревом. Дождаться отдельной синхронизации, сверить `tier: "active"`,
   ID, значения и исходные архивы. Не использовать аккаунт с чужими сессиями.
2. Выполнить `archive_task` с `dryRun:true`, затем запись и синхронизацию.
   Сверить `root.timeTracking` [в NgRx](../../../scripts/browser.mjs) и `data.timeTracking`
   записей `current` обоих хранилищ `archive_young` и `archive_old` базы `SUP_OPS`
   [в IndexedDB](../../../test/roundtrip.mjs). `TREE_DB_MATCH` сам по себе проверяет
   только задачи. Ожидаются пустые карты контекстов в active, ровно по одной записи
   в young, прежние old и метки flush. Повторить после `restore_task` и холодного pull.
3. Обратный путь — архивировать в Web при недавнем `lastTimeTrackingFlush` и сверить
   журнал, MCP и второй профиль SP. Отдельно создать сегодняшний день в стороннем
   контексте: предпросмотр MCP должен вернуть `UNSUPPORTED` без продвижения seq.
