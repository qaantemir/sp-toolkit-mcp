# Входящие TaskRepeatCfg · SP 20.4.0, схема 4

[English](../../en/research/repeat-bulk.md) · [Документация](../README.md)

Сверено с checkout `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`.
[Модуль](../../../src/repeat-bulk.ts) экспортирует `repeatBulkTypes` и `applyRepeatBulk`
для диспетчера `apply`. Это частичный replay. [Тесты](../../../test/repeat-bulk.test.ts)
вызывают модуль напрямую; независимая проверка Web ещё нужна.

## Контракт журнала

Для всех четырёх действий `entityType: TASK_REPEAT_CFG`. В таблице к имени
действия добавляется префикс `[TaskRepeatCfg] `. Снаружи строго
`{actionPayload, entityChanges: []}`. [Захват](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L262-L346)
убирает `type` и `meta`, в том числе `isBulk`. [Конвертер](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/operation-converter.util.ts#L403-L430)
восстанавливает удалённый action с `isRemote: true`.

| Creator | opType | actionPayload | entityId |
|---|---|---|---|
| [Update multiple TaskRepeatCfgs](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.actions.ts#L46-L58) | UPD | `{ids, changes}` — одна общая правка | `ids[0]` |
| [Delete TaskRepeatCfg](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.actions.ts#L66-L77) | DEL | `{id}` | `id` |
| [Delete multiple TaskRepeatCfgs](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.actions.ts#L79-L91) | DEL | `{ids}` | `ids[0]` |
| [Delete Single Instance](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.actions.ts#L93-L107) | **UPD** | `{repeatCfgId, dateStr}` | `repeatCfgId` |

`ids` — 1–1000 уникальных ID до 255 символов, все цели должны существовать.
`entityIds` совпадает с целями по составу и порядку. Для одной цели допустимо
и отсутствие `entityIds`: [сервер сохраняет пустой массив](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L678-L706),
а [GET опускает поле](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-download.service.ts#L75-L94).
Это относится и к bulk, в том числе [суженному DEL](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/conflict-bulk-preservation.service.ts#L139-L189).
Явный `[]`, пропуск части целей, дубликаты и расхождения с payload блокируются.
Самостоятельно сужать операцию или разрешать гонку по порядку доставки нельзя.

## Границы переходов

- **Общая правка.** [Reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.reducer.ts#L79-L104)
  передаёт `changes` в `adapter.updateMany`. Допускается ровно одно поле:
  [`isPaused: boolean`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.reducer.spec.ts#L362-L380)
  или [`projectId`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/task-repeat-cfg.service.spec.ts#L289-L304).
  Пауза требует исходного boolean и корректного `resumeOnDay`, если задан.
  В отличие от одиночного UPD, bulk сохраняет `resumeOnDay` и не обрабатывает
  `clearedFields`. Проект должен существовать, быть открытым и неархивным.
  [Модель](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/task-repeat-cfg.model.ts#L35-L62)
  допускает `null`; принимаем только правила с проверенными тегами, хотя бы
  одним помимо `TODAY`. Старый пример с `null` в [ветке удаления проекта](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.reducer.ts#L45-L70)
  закомментирован. Генерация такой серии [зависит от активного контекста](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/task-repeat-cfg.service.ts#L672-L689).
  Уже созданные задачи не переносятся. Другие `Partial<TaskRepeatCfg>`, сочетания
  полей и очистки отклоняются: подтверждения таких bulk-записей нет.
- **Оба DEL.** Feature reducer удаляет только записи правил. Одиночный `removeOne`
  зарегистрирован дважды, второй вызов ничего не меняет. Отвязку выполняет
  исключительно другой action — [`[Task Shared] deleteTaskRepeatCfg`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L599-L608)
  с `{taskRepeatCfgId}` через [meta-reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-repeat-cfg-shared.reducer.ts#L16-L54)
  и [обработчик архивов](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L53-L75).
  Требуем оба архива и отсутствие `repeatCfgId` на любую цель в active, young,
  old и [вложенных копиях детей](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.selectors.ts#L60-L77).
  Это строже [SP, допускающего устаревшие архивные ссылки](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/validation/data-repair.ts#L1161-L1184).
- **Исключение даты.** [Старый reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.reducer.ts#L105-L122)
  добавляет календарный `YYYY-MM-DD` в конец `deletedInstanceDates`. Допустим
  отсутствующий список или массив уникальных дат. [Повтор даты](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.reducer.spec.ts#L396-L469)
  даёт проверяемое неизменное состояние; отсутствие правила — отказ. Меняется
  только список: без удаления экземпляра, сдвига курсора и переоценки расписания
  по часам получателя. В [текущем сервисе](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/task-repeat-cfg.service.ts#L166-L184)
  пропуск записывается обычным `Update TaskRepeatCfg` с полным списком (#11699).

[Эффект перепланирования](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.effects.ts#L322-L337)
слушает одиночный UPD через [LOCAL_ACTIONS](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/local-actions.token.ts#L9-L38).
Отдельные действия клиента должны прийти через журнал. До возврата состояния
модуль сравнивает весь результат `vendor/reducers.js` с ожидаемыми `ids`, `entities`
и неизменными остальными срезами. Отказ любой цели блокирует всю запись.

## Независимый Web-сценарий после подключения

1. В одноразовой локальной среде с E2EE и двумя чистыми профилями SP той же
   ревизии подготовить свои синтетические правила с будущим стартом. Для DEL
   нужны правила без экземпляров; оставить контрольную серию с задачей.
   Зафиксировать seq, порядок и поля правил, задачи и оба архива.
2. У автора вызвать [методы сервиса](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/task-repeat-cfg.service.ts#L119-L164)
   `updateTaskRepeatCfgs` и `deleteTaskRepeatCfgsNoTaskCleanup` с одной и
   несколькими целями. Проверить паузу с прежним `resumeOnDay` и смену проекта.
   Обычная кнопка удаления вызывает shared DEL. Для feature DEL нужен оригинальный
   creator из тестового производителя. Для `Delete Single Instance` взять
   синтетическую историческую запись и повтор той же даты с другим ID операции:
   creator помечен replay-only, из современного UI эту запись получить нельзя.
3. На каждом seq сверить фактическую операцию, `taskRepeatCfg` целиком в NgRx
   второго Web и MCP, порядок исключений, курсор, задачи, проекты, теги и оба
   архива в IndexedDB. Повторить после холодного старта. Отдельно проверить
   отказ MCP при конфликте двух авторов и при DEL со ссылкой, без продвижения
   курсора. Не считать проверку одного `get_recurrence` сверкой полного состояния.

Локально: `NODE_TLS_REJECT_UNAUTHORIZED=1 node_modules/.bin/vitest run --no-cache test/repeat-bulk.test.ts` — 14/14.
