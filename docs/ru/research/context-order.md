# Входящие порядок и настройки контекстов · SP 20.4.0, схема 4

[English](../../en/research/context-order.md) · [Документация](../README.md)

Сверено с checkout `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`.
[Модуль](../../../src/context-order.ts) экспортирует `contextOrderTypes` и `applyContextOrder`.

| Creator | entityType / [opType](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/sync-core/src/operation.types.ts#L5-L10) | actionPayload | entityId |
|---|---|---|---|
| [`[Project] Update Project Order`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.actions.ts#L64-L76) | PROJECT / MOV | `{ids}` | `ids[0]` |
| [`[Tag] Update Tag Order`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.actions.ts#L72-L84) | TAG / MOV | `{ids}` | `ids[0]` |
| [`[Tag] Update Advanced Config`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.actions.ts#L86-L97) | TAG / UPD | `{tagId, sectionKey, data}` | `tagId` |
| [`[Project] Update Project Advanced Cfg`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.actions.ts#L47-L62) | PROJECT / UPD | `{projectId, sectionKey, data}` | `projectId` |

[Захват](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L262-L346)
убирает `type` и `meta` (включая `isBulk` у MOV). Оболочка строго
`{actionPayload, entityChanges: []}` по [экстрактору](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-capture.service.ts#L239-L262).
`entityIds` должен совпасть с целями payload **в том же порядке**, до дополнения списков.
Для единственной цели, включая MOV, допустимо отсутствие поля: [сервер хранит `[]`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L678-L706),
а [GET опускает поле](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-download.service.ts#L75-L94).
Явный пустой массив не принимается. Проверяются [лимиты](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/shared-schema/src/supersync-http-contract.ts#L56-L66)
(1–1000 уникальных ID до 255 символов), соответствие `ids` и `entities`, наличие всех целей и связи задач.

## Границы replay

- [Теги](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.reducer.ts#L355-L368):
  меняется только `tag.ids`. Требуется полная перестановка, включая `TODAY` и системные теги,
  если они есть. Одной проверки длины в SP недостаточно для защиты от подмены ID.
- [Проекты](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.reducer.ts#L256-L303):
  меняется только `project.ids`. Существующий `INBOX_PROJECT` идёт первым, в полном списке
  может быть передан или опущен. [Частичные списки](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.reducer.spec.ts#L19-L81)
  принимаются без Inbox и только при точном совпадении состава одной группы:
  видимые неархивные → дописать архивные, затем скрытые; все неархивные → дописать архивные;
  архивные → поставить перед ними все неархивные. Добавленные группы сохраняют исходный порядок.
  В первой ветке SP дважды добавляет проект, одновременно архивный и скрытый. При таком
  пересечении, смешанном составе или риске повторной вставки Inbox — `REFERENCE`.
- [Настройки проекта](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.reducer.ts#L233-L254)
  и [тега](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.reducer.ts#L370-L387):
  по [модели](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/work-context/work-context.model.ts#L40-L42)
  допустим только `sectionKey: "worklogExportSettings"`. [WorkContextService](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/work-context/work-context.service.ts#L834-L855)
  выбирает действие по типу активного контекста. SP [передаёт настройки экспорта](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/worklog/worklog-export/worklog-export.component.ts#L228-L235);
  reducer поверхностно объединяет `data` с прежней секцией, заменяя `cols` целиком.
  Разрешён непустой набор [полей модели](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/worklog/worklog.model.ts#L59-L92):
  после слияния нужны `cols` (возможны повторы и `[]`), `groupBy`, `separateTasksBy`.
  [Округления](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/round-time-option.model.ts#L1)
  `roundWorkTimeTo`, `roundStartTimeTo`, `roundEndTimeTo` — `5M`, `QUARTER`, `HALF`, `HOUR`
  или `null`; пропуск сохраняет старое значение. Отсутствие `advancedCfg` допустимо
  только у проекта. Неизвестные исходные поля сохраняются, новые отклоняются.

## Effects и проверка

В [реестре meta-reducers](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/meta-reducer-registry.ts#L134-L171)
не найдено дополнительных переходов для этих действий. При [bulk replay](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/bulk-hydration.meta-reducer.ts#L18-L42)
отдельные действия не попадают в Effects. [Перенос backlog](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.effects.ts#L61-L72)
слушает другой `updateProject`, [ремонт TODAY](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.effects.ts#L168-L189)
защищён от запуска во время синхронизации. Перестановка контекстов не меняет `taskIds`
или `menuTree`: [меню записывается отдельными действиями](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/menu-tree/menu-tree.service.ts#L175-L181).
Вызовов обоих MOV из рабочего UI этой ревизии не найдено.

[Тесты](../../../test/context-order.test.ts) вызывают модуль напрямую. Результат `reduce` сравнивается
с ожидаемым состоянием всего корня NgRx; расхождение или исключение — `REDUCER`.
Отдельно в Node через esbuild (`write: false`) из указанного checkout собраны оригинальные
creators, `OperationCaptureService`, [конвертер](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/operation-converter.util.ts#L403-L430),
bulk/section/project/tag meta-reducers и reducers проектов, тегов, задач и меню.
Для 12 синтетических JSON-операций (5 вариантов порядка проектов, порядок тегов,
2 одноэлементных MOV, по 2 UPD каждого типа) совпали прямое применение, bulk replay
и MCP после сопоставления имён срезов. Отдельно воспроизведён дубль скрытого архивного
проекта и проверен отказ MCP. Оболочка собрана по коду захвата и нормализации сервера;
полный клиент, Web и обмен с SuperSync в этой проверке не запускались.
