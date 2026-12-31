# Входящий `[Archive] Compress Archive` · SP 20.4.0, схема 4

[English](../../en/research/archive-compress.md) · [Документация](../README.md)

## Проверка SP Web → локальный SuperSync → MCP

**Один локальный прогон прошёл.** После `LWW_COLD_MATCH 45` оригинальный Web
отправил сжатие на seq 46. Заметка исчезла, задача и её время сохранились:
`ARCHIVE_COMPRESS_DB_MATCH 46`, `ARCHIVE_COMPRESS_QUERY_MATCH 46`,
`ARCHIVE_COMPRESS_COLD_MATCH 46`, `MATCH_COLD_STDIO 46`, `LWW_WEB_OK`.

На [стенде с оригинальным Web](../testing.md#сравнение-с-официальным-клиентом)
и с готовым `dist`:

```sh
NODE_TLS_REJECT_UNAUTHORIZED=1 node scripts/browser.mjs "$sp" --lww
```

Только в `--lww` [архивная задача](../../../test/roundtrip.mjs#L378-L419) завершена
366 дней назад и содержит непустое `notes`. Обычный `Flush Young to Old`
переносит её в `archiveOld` вместе с заметкой. Сам перенос не доказывает сжатие.

После `LWW_COLD_MATCH` [отдельный шаг](../../../test/roundtrip.mjs#L513-L576)
проверяет принадлежность задачи и проекта запуску, отсутствие других архивных
задач и сессий, обе метки flush и актуальность `seq`. [Сверка с Web](../../../scripts/cloud-browser.mjs#L362-L403)
читает `current.data` из `SUP_OPS.archive_young` и `SUP_OPS.archive_old`.
Затем тест вызывает оригинальный action creator и передаёт действие в NgRx
Web. Операцию формирует, шифрует и отправляет сам SP.

- В журнале ожидается ровно одна новая операция `ALL/BATCH` без `entityId` и
  `entityIds`. После расшифровки должны совпасть обе метки времени в
  `actionPayload` и пустой `entityChanges`. ID проверяется при replay.
- Единственное ожидаемое изменение состояния MCP — исчезновение `notes` у
  архивной задачи. Сравнение с IndexedDB идёт по JSON: в SP поле может иметь
  значение `undefined`. ID, проект, `doneOn`, 60 000 мс, дневная запись и
  метки `lastTimeTrackingFlush` должны сохраниться.
- До и после сжатия stdio проверяет `list_archived_tasks`, `get_archived_task`
  и `get_worklog`. Холодный `pull()` сверяет `seq`, множество ID операций,
  часы и оба архива. После `sync_pull` с `rebuild:true` stdio повторяет запросы.
  Новый процесс после закрытия браузера отдельно проверяет `seq`.

## Дерево в отдельной лаборатории

`npm run test:e2e -- "$sp" --archive-compress-tree`:
на seq 10 в архиве родитель и два ребёнка (60 000 и 120 000 мс).
После операции Web на seq 11 остался один лист, дневной worklog до и после —
180 000 мс. Сверены IndexedDB, оба среза холодного replay и новый stdio.
Это отдельный опыт без сессий; перенос старого листа проверяется в `--lww`.

## Контракт и границы

В ревизии `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8` [диалог][dialog]
задаёт `oneYearAgoTimestamp = timestamp − 365 × 86 400 000`. В [действии][action]
нет списка задач. [Захват][capture] сохраняет порог отправителя. Локальный
[эффект][effect] и [удалённый replay][replay] вызывают один [обработчик][handler].
Он применяет переданный порог независимо от часов получателя. Архивы хранятся
вне NgRx: [сервис][service] под блокировкой `TASK_ARCHIVE` сохраняет их
[одной транзакцией IndexedDB][store]. Эта блокировка локальна для клиента.

Для `(doneOn || 0) < oneYearAgoTimestamp` SP очищает непустые заметки и часть
issue-полей корней. В корректном дереве отдельные записи детей удаляются
**независимо от возраста**. [Вложенные копии][flatten] `subTasks` могут
сохраниться, но [восстановление в SP][restore] читает детей по `subTaskIds`.
Время детей повторно не добавляется. Бывший родитель становится листом,
и [Worklog](worklog-totals.md) начинает учитывать всю его дневную сумму.
[MCP](../../../src/archive.ts#L276-L355) проверяет оба среза, связи и покрытие
дневных сумм детей. При отсутствии среза replay останавливается; SP может
подставить пустой архив. Для запуска сжатия используйте диалог SP.

`--archive-issue` создаёт в новом профиле Web исторический лист до первого
зашифрованного снимка. На seq 2 оригинальный Web очистил заметку, ссылку
на провайдера и пять служебных полей, сохранил issueId, issueType и время.
IndexedDB совпала с холодным и инкрементальным replay. Создание через обычный
`moveToArchive` не расширяли: отсутствующий активный провайдер даёт REFERENCE,
расширенный payload архивирования — UNSUPPORTED. Равенство порогу, повтор и отказ на повреждённом дереве —
[модульные сценарии](../../../test/archive.test.ts#L471-L562). Одновременные
правки и получение сжатия вторым Web здесь не проверяются.

[dialog]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/dialog-archive-compression/dialog-archive-compression.component.ts#L96-L108
[action]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/store/archive.actions.ts#L41-L60
[capture]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L297-L346
[effect]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.effects.ts#L73-L102
[replay]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/sync-core/src/replay-coordinator.ts#L228-L257
[handler]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L409-L416
[service]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/archive-compression.service.ts#L79-L185
[store]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/persistence/archive-store.service.ts#L270-L294
[flatten]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.selectors.ts#L60-L77
[restore]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/restore-archived-task.service.ts#L67-L87
