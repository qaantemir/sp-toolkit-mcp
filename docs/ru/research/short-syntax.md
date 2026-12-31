# Входящий `[Task Shared] applyShortSyntax`

[English](../../en/research/short-syntax.md) · [Документация](../README.md)

Частичный replay для [SP 20.4.0, `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8).
[`applyShortSyntax`](../../../src/short-syntax.ts) получает результат разбора заголовка.
Повторный разбор текста мог бы выбрать другое «завтра», язык, настройки или ID.

## От заголовка до журнала

- [ShortSyntaxEffects](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/short-syntax.effects.ts#L63-L149)
  слушает локальные `addTask`, `addSubTask` и `updateTask` только с `title`, учитывает
  `isIgnoreShortSyntax` и читает задачу **после** исходного действия. При создании теги
  объединяются, при редактировании могут заменяться. [Следующее действие](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/short-syntax.effects.ts#L180-L315)
  уже содержит изменения, цель переноса и план. Перед абсолютной записью времени
  SP сбрасывает накопленную дельту. [Создание новых тегов](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/short-syntax.effects.ts#L324-L368)
  после подтверждения — отдельные операции.
- [Creator](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L610-L640):
  `isPersistent: true`, `TASK / UPD`, `entityId = task.id`, даже при смене проекта
  у дерева. [Захват](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L262-L346)
  исключает `type` и `meta`, пишет `{actionPayload, entityChanges: []}`.
  [Исключение для дельт времени](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-capture.service.ts#L239-L262)
  здесь не действует. `entityIds` — ровно `[task.id]` или отсутствует
  [после выдачи сервером](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-download.service.ts#L75-L85).
- `actionPayload`: обязательны `task` и `taskChanges`; допустимы `targetProjectId`,
  `schedulingInfo`, `isAddToBottom`, `isIndirectDateChange` и пара полей автоплана.
  Копия `task` должна совпасть с активной задачей, включая заголовок, дерево, теги,
  дни и вложения. Исключения: пропущенные JSON поля `undefined` верхнего уровня
  и [локальная метка `modified` предыдущего `updateTask`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-crud.reducer.ts#L979-L997).
  Копия не заменяет сущность. Отсутствующая цель, устаревшие связи, пустое действие
  и неизвестные поля изменений блокируют шаг.
- [Конвертер](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/operation-converter.util.ts#L403-L429)
  ставит `meta.isRemote: true`. [LOCAL_ACTIONS](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/local-actions.token.ts#L12-L38)
  не запускает заново эффекты [календаря](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/calendar-integration/time-block/time-block-sync.effects.ts#L98-L138)
  и [issue sync](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/issue/two-way-sync/issue-two-way-sync.effects.ts#L245-L306).
  Действия нет в [списке архивного обработчика](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L53-L67).

## Что проверяет replay

В [порядке registry](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/meta-reducer-registry.ts#L138-L166)
сначала работает deadline (фаза 4), затем [short syntax](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/short-syntax-shared.reducer.ts#L64-L172)
(фаза 7). Одно действие передаётся в `reduce` на изолированной копии. До этого
`validate` проверяет исходное и рассчитанное состояние, включая секции и архивы.
Сравнивается весь корень NgRx, включая неизменяемые срезы и точные позиции.
Частичное применение, посторонняя правка или исключение дают `REDUCER` без payload.

- Принимаются непустой `title`, числовой `priority` 1–3, обычные `tagIds` без
  дублей и добавление [URL-вложений](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/short-syntax.ts#L1707-L1758).
  Весь список вложений должен состоять из простых [HTTPS LINK](../../../src/attachments.ts)
  с уникальными ID и путями, старый список — его точный префикс. У задач с `issueId`
  допустим признак импорта `isIndirectDateChange: true`; приоритет, дедлайн, вложения
  и перенос для них исключены.
- [Перенос](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/short-syntax-shared.reducer.ts#L174-L221)
  исключает корень из основного списка либо backlog, добавляет в основной список
  другого проекта, меняет `projectId` детей. Подзадачу отдельно, связанную с issue
  или повтором семью и перенос с осиротевшей секцией не принимаем.
  `isAddToBottom` задаёт позицию новой задачи. Без флага проект получает её в конец,
  [новые теги](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-helpers.ts#L78-L123)
  и день Planner — в начало. Сохранившиеся теги не меняют порядок.
- У листа `timeSpentOnDay` [задаёт абсолютное значение одного дня](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/short-syntax.ts#L1505-L1541).
  Прочие дни сохраняются. Родитель получает [разницу](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.util.ts#L206-L291),
  сохраняя собственное время. Только при наличии `timeEstimate` у ребёнка
  пересчитывается [остаток по незавершённым детям](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/util/sum-sub-task-time-left.ts#L10-L18).
  Изменение агрегатов напрямую и переполнение исключены.
- [Дедлайн](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-deadline.reducer.ts#L212-L240)
  задаётся днём либо временем, очищает второе поле и `deadlineRemindAt`.
  Для [автоплана](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/util/get-deadline-auto-plan-fields.ts#L63-L152)
  нужны согласованные с дедлайном `autoPlanToday` и `autoPlanStartOfNextDayDiffMs`
  автора. Проверяется предыдущий план, завершение и наличие родителя в Today.
  Последующий явный план в том же действии имеет приоритет.
- [План на день](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/short-syntax-shared.reducer.ts#L296-L371)
  очищает время и напоминание, переносит карточку в Planner либо `TODAY.taskIds`
  (`isAddToTop`), не добавляя `TODAY` в `task.tagIds`. Разрешена и форма effect
  с `dueDay: null`, `dueWithTime` того же календарного дня, `hasPlannedTime: false`.
  [План со временем](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/short-syntax-shared.reducer.ts#L227-L290)
  меняет порядок Today только при входе/выходе. `remindAt: null` или отсутствие
  поля не снимает прежнее напоминание; значение позже нового времени отклоняется.

**Граница дня.** В отличие от автоплана, `schedulingInfo` сравнивается с локальным
[`appState` получателя](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/config/store/global-config.effects.ts#L228-L271).
MCP берёт день один раз из часов процесса, `TZ` и `globalConfig.misc`, как для
[Planner](../../../src/planning.ts). `op.timestamp` его не заменяет. При повторном
холодном чтении в другой день порядок Today и Planner может отличаться. Смена
настроек посреди одного bulk replay и разные часовые пояса клиентов не проверены.

## Свидетельства и ограничения

[16 тестов](../../../test/short-syntax.test.ts) прошли локально. Отдельно в памяти
Node из чистого checkout собраны creator, `convertOpToAction`, meta-reducers
section/deadline/planner/short-syntax и feature reducers tasks/projects/tag/planner/section.
Полный результат совпал в 11 синтетических случаях, включая перенос семьи,
оба конца списков, автоплан с явным планом, время ребёнка и HTTPS-ссылку.

Две дополнительные пробы на pinned `reduce` показали:

1. При назначении точного времени старый `dueDay` очищается, но существующая
   карточка дня остаётся в Planner. Такой переход отклоняется.
2. При одновременных `targetProjectId` и `isMoveToBacklog: true` ID оказался в
   основном списке цели и в backlog источника. Локальный effect SP передаёт `false`.
   Запрос `true` не поддерживается. Для этих случаев в SP можно отдельно снять
   прежний план, перенести задачу и назначить время через штатные команды.

Для подключения: `shortSyntaxTypes` и `applyShortSyntax` в `src/state.ts`,
`short-syntax` в `scripts/catalog.mjs`, `shortSyntaxSharedMetaReducer` в сборке
по registry. Независимый Web, облако, конкурентные изменения и перезапуск клиента
не проверялись. На [слияние конфликтов](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/conflict-disjoint-merge.util.ts#L99-L141)
этот обработчик не претендует.
