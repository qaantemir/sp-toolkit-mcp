# Архив и правила повторения: требования к записи и replay

[English](../../en/research/archive-repeat.md) · [Документация](../README.md)

Сверено с [Super Productivity, `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app).
Пути ниже относительно `src/app`. Для архива приведены границы реализации и
локальные проверки. В [каталоге](operation-catalog.md) совпадение имени
обработчика не доказывает совместимость всего сценария.

## Контракт

| `actionType` | `entityType` / `opType` / `entityId` | `actionPayload` |
|---|---|---|
| `[Task Shared] moveToArchive` | `TASK` / `UPD` / первый корень | `{tasks: TaskWithSubTasks[]}` |
| `[Task Shared] restoreTask` | `TASK` / `UPD` / `task.id` | `{task, subTasks: Task[], restoreToToday?: {today, startOfNextDayDiffMs}}` |
| `[Archive] Flush Young to Old` | `ALL` / `BATCH` / нет | `{timestamp}` |
| `[Archive] Compress Archive` | `ALL` / `BATCH` / нет | `{timestamp, oneYearAgoTimestamp}` |
| `[TaskRepeatCfg][Task] Add TaskRepeatCfg to Task` | `TASK_REPEAT_CFG` / `CRT` / `taskRepeatCfg.id` | `{taskId, taskRepeatCfg, startTime?: string, remindAt?: string}` |
| `[Task Shared] deleteTaskRepeatCfg` | `TASK_REPEAT_CFG` / `DEL` / `taskRepeatCfgId` | `{taskRepeatCfgId}` |

Источники: [shared actions](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L204-L263)
и строки 47–85, 600–609; [repeat actions](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.actions.ts#L8-L25).
Для archive даже один корень — `isBulk: true` в meta. По
[`collectArchivedTaskEntityIds`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L46-L86)
и [захвату операции](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L297-L346)
`entityId` — первый корень, `entityIds` — сначала корни, затем дети без дублей.
Restore — одиночный UPD с ID корня, не `restoreDeletedTask`. В обоих случаях
`entityChanges: []`. В [реализации](../../../src/archive.ts) один корень, до 999
детей, обязательный полный список ID для переноса дерева. Старые операции без
ID детей и массовый перенос нескольких корней отклоняются: неполный список
не защищает от конкурентной правки ребёнка. Для `ALL` ID не указываются.

## Перемещение и восстановление

1. `archive_task` и `restore_task` принимают ID корня. Из полного состояния
   собираются снимки в порядке `subTaskIds`, включая `subTasks: []` для листа
   при переносе. Проверяются обратные `parentId`, общий проект, уникальность
   ID между active/young/old, суммы по дням и итог каждой задачи. Требуется
   завершённый корень с `doneOn`; дети могут быть открыты. Вся группа
   должна находиться в одном срезе. Маркер в любой из задач блокирует запись.
   При replay сравниваются все поля снимков, кроме валидных `modified`:
   NgRx выставляет их локально. В результате остаются метки отправителя.
   Очищенные в NgRx поля со значением `undefined` не входят в снимок, как и
   при передаче через JSON. Действующее расписание по-прежнему блокирует перенос.
2. `features/tasks/store/task.reducer.ts:645` и `root-store/meta/task-shared-meta-reducers/`
   (`task-shared-lifecycle.reducer.ts:38–55`, `section-shared.reducer.ts:396–443`)
   удаляют активные задачи и чистят ссылки во всех проектах, тегах и секциях.
   [Lifecycle](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-lifecycle.reducer.ts#L38-L228)
   учитывает даже детей с обратной ссылкой, отсутствующих в payload. Поэтому
   рассогласованное дерево, чужие ссылки, текущий таймер, членство в секции,
   планировщике или Today, расписание, напоминания, дедлайны, привязки к
   повтору, интеграции и непустые вложения блокируют операцию. Поддержаны
   обычные теги с двусторонними ссылками, заметки, приоритеты, оценки и
   `timeSpentOnDay`. Повторно складывать время детей с родительским нельзя.
3. [ArchiveOperationHandler](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L251-L281):
   [локальный SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task-archive-orchestrator.service.ts#L112-L130)
   пишет архив до dispatch; при remote после reducers всего пакета
   отбрасывает уже отсутствующие теги и вызывает `writeTasksToArchiveForRemoteSync`.
   В MCP отсутствующий тег или конфликтующая правка связей блокирует replay.
   [ArchiveService](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/archive.service.ts#L327-L378)
   разворачивает дерево, заменяет записи young и перераспределяет **общий**
   `timeTracking` по логическому дню через `sortTimeTrackingDataToArchiveYoung`.
   Принимаем только пустой активный `timeTracking: {project:{}, tag:{}}`:
   день получателя не передаётся. Это не ограничение на время самих задач.
   [`flattenTasks`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.selectors.ts#L60-L77)
   оставляет вложенные снимки у родителя и создаёт отдельные строки детей с
   `subTasks: []`. ID молодого архива сортируются. Строки 27–65 сервиса:
   `_hideSubTasksMode` очищается, открытый ребёнок остаётся открытым без
   `doneOn`, завершённый без метки получает `doneOn` родителя.
4. Restore удаляет из архива `[task.id, ...task.subTaskIds]`, а не ID из
   отдельного `subTasks`. Источник детей — отдельные сущности молодого или
   старого архива. Корень открывается без `doneOn` в конце `project.taskIds`,
   даже при переносе из backlog. Теги получают ID корня и детей в порядке
   дерева, без изменения порядка остальных задач. Архивные сессии остаются
   в архиве. В отличие от SP, при удалённом или неактивном проекте, устаревших
   тегах или уже активном корне операция отклоняется. MCP отправляет вариант
   без Today. Для входящего [восстановления из Web](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/restore-archived-task.service.ts#L71-L88)
   требуется совпадение `task.dueDay` с `restoreToToday.today`. Оригинальный
   scheduling reducer ставит в начало Today только корень.

## Перенос между архивами и сжатие

Оба [действия](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/store/archive.actions.ts#L29-L60)
поддержаны только для входящего журнала. [Обработчик SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L359-L416)
выполняет flush по `timestamp` события: строго старше 21 дня, дети вместе
с родителем, перенос всех сессий, обновление `lastTimeTrackingFlush` в обоих
архивах. MCP не запускает flush по собственным часам.

При [сжатии](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/archive-compression.service.ts#L79-L185)
удаляются отдельные дочерние сущности **любого возраста** и очищаются
`subTaskIds`. Родительское время уже включает их вклад. Вложенный кеш
`subTasks` upstream оставляет: он не является источником детей при восстановлении.
Общие суммы родителей сохраняются, но детализация по детям и их тегам теряется.
Worklog MCP считает только листья: если у родителя было собственное время
сверх суммы детей, после сжатия оно тоже попадёт в статистику проекта.
Только для `(doneOn || 0) < oneYearAgoTimestamp` удаляются непустые `notes`,
`issueProviderId`, `issueWasUpdated`, `issueLastUpdated`, `issueAttachmentNr`,
`issuePoints` и `issueTimeTracked`. `issueId`, `issueType`, `issueLastSyncedValues`,
порядок корней, сессии и метки архива сохраняются. Используется присланный порог
(в [диалоге SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/dialog-archive-compression/dialog-archive-compression.component.ts#L98-L105)
это `timestamp − 365 дней`). До публикации обоих срезов проверяются связи
и покрытие времени детей родительскими суммами на каждый день. Для запуска
необратимого сжатия используйте диалог оригинального SP.

## Проверки архива

`node_modules/.bin/vitest run test/archive.test.ts`: 12/12. В том числе
создание двух детей и запись 1000 + 2000 мс через команды и reducers,
перенос и возврат 3000 мс, снятие расписания ребёнка до переноса;
три ребёнка с разными статусами и общими тегами,
оба архива, Today, повтор сжатия, подмена снимков, разделённое дерево,
недоучёт времени и отказ без частичных изменений.

Дополнительно на синтетическом `family()` с корнем в backlog в памяти Node
сопоставлены JSON-состояния с телами `handleMoveToArchive`, `handleRestoreTask`,
`flattenTasks`, `mapTasksToArchiveFormat`, `replaceTasksInArchive` и
`_compressArchiveData` из зафиксированного SHA, с адаптерами NgRx из vendor.
Срезы задач, проекта, тегов и молодого архива совпали. Эта локальная сверка
не проверяет доставку SuperSync, пакетные гонки и IndexedDB независимого Web.

## Правило повторения

- `features/task-repeat-cfg/task-repeat-cfg.service.ts:96–129` создаёт новый
  nanoid и передаёт проект и полное правило. Проверять отсутствие правила
  у задачи, уникальность ID, проект, теги и допустимость календаря.
  `store/task-repeat-cfg.reducer.ts:71–79` добавляет правило, а
  `features/tasks/store/task.reducer.ts:657` связывает задачу через `repeatCfgId`.
- [Локальные эффекты](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.effects.ts#L89-L310)
  не запускаются от удалённого CRT. Отправитель должен рассчитать первый
  экземпляр, обновить `subTaskTemplates`, `lastTaskCreationDay`, `lastTaskCreation`,
  согласовать `created`, дедлайн и планирование. Для валидных `startTime` и
  `remindAt` использовать `scheduleTaskWithTime` без второго `dueDay`.
  При отсутствии допустимого дня до конца периода сохранить дату задачи.
  Сверить последовательность дополнительных UPD с журналом клиента; принимать
  их при replay без повторной генерации. После частичного успеха перечитать
  журнал по исходным ID, не повторять CRT. Проверить два генератора, DST,
  исключения и перезапуск на границе дня.
- Удалять через **shared** DEL. `task-repeat-cfg-shared.reducer.ts:16–51`
  очищает `repeatCfgId` у всех активных экземпляров; handler:464–473 вызывает
  `features/archive/task-archive.service.ts:480–504` для архивных без нового
  dispatch. Проверить сохранность самих задач и отсутствие ссылок во всех
  трёх хранилищах. `[TaskRepeatCfg] Delete TaskRepeatCfg` с `{id}` и bulk
  `{ids}` удаляют записи адаптера без этого полного каскада; не использовать
  для очистки и не подменять ими shared DEL.

## Синтетическая проверка и очистка (план, не выполнялась)

1. Изолированная локальная лаборатория, два профиля SP и MCP. Зафиксировать
   логический день, исходный seq, состав сущностей, порядок списков и время.
   Для первого прогона исключить перенос чужой истории: пустой исторический
   `timeTracking`. Префикс UUID запуска, реестр возвращённых ID и ID операций.
2. Создать два независимых корня без интеграций, таймера и напоминаний.
   A завершить с известным `doneOn`, архивировать и восстановить без Today.
   B создать и запланировать сегодня, добавить приостановленное дневное правило
   без времени и детей; проверить якорь и отсутствие лишнего экземпляра.
   Отдельно в одноразовой локальной базе проверить дерево, старый архив,
   историческое время и DEL при активных и архивных ссылках.
3. Повторить в обе стороны SP ↔ MCP. После каждого шага сверить принятие,
   журнал, независимое состояние SP после эффектов и холодный replay.
   Проверить дубликат, потерю ответа, конкурентного ребёнка, чужую ссылку,
   неверный `entityId` и запрет записи без разрешений.
4. Для очистки повторно прочитать состояние и проверить весь каскад по реестру.
   Только в `read-write` с `SP_ALLOW_DESTRUCTIVE_OPERATIONS` удалить своё
   правило shared DEL, проверить отвязку, восстановить оставшиеся архивные
   корни и удалить свои задачи штатным клиентом. Сверить отсутствие ID и
   ссылок, порядок остальных задач и суммы времени. При неизвестной связи
   остановить очистку затронутого набора и записать остатки. Не удалять по
   префиксу, не сбрасывать журнал и не заменять снимок.
