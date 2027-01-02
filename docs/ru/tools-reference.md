# Инструменты stdio · 52 по умолчанию + 112 в режиме read-write

[English](../en/tools-reference.md) · [Документация](README.md)

Создано `npm run docs` из [реестра](../../src/queries.ts) и [примеров](../../test/examples.ts).
По умолчанию доступны только запросы. Запись требует read-write и SP_CLIENT_ID.
Для команд с отдельным разрешением задайте SP_ALLOW_DESTRUCTIVE_OPERATIONS=true.
Удаление задач (включая пакет), тегов, проектов, папок меню, правил повтора и архивация задач требуют остановить
остальных авторов и задать SP_EXCLUSIVE_WRITER=true (кроме dryRun). Это проверяется
также при повторной отправке из очереди; EXCLUSIVE_REQUIRED означает отказ до POST.
Для семи каскадов сначала передайте dryRun:true, проверьте affectedIds и получите
явное подтверждение пользователя. В том же процессе повторите точные параметры
без dryRun с полученным confirmationId в течение 120 с. Новый план заменяет старый.
При CONFIRMATION_REQUIRED заново проверьте состояние и сформируйте новый план.
Сервер не блокирует других авторов. Перед изменением взять expectedSeq из sync_status.
complete_task может дополнительно обновить правило или создать наступивший повтор; эти шаги не атомарны.
Обычная одиночная команда отправляет одну операцию;
результат data = {id,operationId,status:"confirmed"}. CONFLICT или UNCONFIRMED:
перечитать состояние, не повторять вслепую. REJECTED — отказ сервера.
Для родителя можно менять текст и приоритет; оценка времени задаётся на листьях.
Для связанных issue и правил повтора действуют [отдельные ограничения](features.md).
При APPLIED_REFRESH операция уже принята, нужен новый pull. При APPLIED_OUTBOX
доставка подтверждена, очистка локального слота не подтверждена: проверить очередь,
не повторять создание. У generate_occurrence
ответ содержит id, ruleId, date, count, createdTaskIds и operationIds. Preview не
записывает данные, partial перечисляет только подтверждённые операции и созданные задачи.
Конфликт часов, разрыв или неизвестная операция блокируют результат.
Ответ: structuredContent и тот же JSON в text, `{seq,checkedAt,data}`.
Для списка data = `{items,total,offset}`; календарные списки дополнительно возвращают today.
Одиночный объект — только разрешённые поля, время в ms. Вход — строгий объект:
звёздочка означает обязательность, неизвестные поля запрещены. Периоды включают обе даты.
Ошибка: isError и `{error:{code},lastAcceptedSeq}`, без устаревших данных.
При [CASCADE_CONFLICT](security.md#гонка-удаления) error содержит serverSeq
каскада и при совпадении с локальной очередью — operationId. Не повторять операцию.
INVALID_PARAMS — проверить схему, NOT_FOUND — ID, MISSING_SLICE / MISSING_TIME —
неполный снимок, RESULT_LIMIT — уменьшить выборку. Прочие коды: [диагностика](release/diagnostics.md).
Примеры относятся к тестовому снимку, замените ID на собственные тестовые.

## list_menu

Пункты меню в порядке обхода в глубину: parentId, тип, имя папки и признак раскрытия.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `menuType`*: `"PROJECT" | "TAG"`

`{"menuType":"PROJECT"}`

## list_link_attachments

Публичные HTTPS-закладки активной задачи. Другие вложения и непубличные URL не возвращаются.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `id`*: `string minLength=1, maxLength=255`

`{"id":"t"}`

## list_issue_providers

Только ID, типы и признак включения источников задач. Без настроек и учётных данных.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## list_plugins

Только идентификаторы синхронизированных плагинов и признак включения.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## get_plugin_storage_stats

Число плагинов и сохранённых записей без ключей и содержимого.

read-only · Без параметров.

`{}`

## list_legacy_reminders

ID и время старых напоминаний из снимка. Для текущих задач используйте list_reminders.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## list_reminders

Напоминания о запланированном времени и дедлайнах открытых задач в неархивных проектах.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## get_task_settings

Сохранённые значения по умолчанию для задач и граница логического дня. Без шаблонов и настроек синхронизации.

read-only · Без параметров.

`{}`

## get_metric

Оценки, заметки, размышления и фокус-сессии за день. Если записи нет, возвращает null.

read-only · `date`*: `date`

`{"date":"2026-03-01"}`

## list_boards

Доски в порядке отображения, при необходимости с ID и заголовками панелей.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `includePanels`: `boolean default=false`

`{"includePanels":true}`

## list_sections

Секции проекта в порядке отображения с упорядоченными ID задач.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `projectId`: `string minLength=1, maxLength=255`

`{}`

## list_tasks

Активные задачи в порядке хранения. Фильтры по проекту, тегу и завершённости.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `projectId`: `string minLength=1, maxLength=255`; `tagId`: `string minLength=1, maxLength=255`; `done`: `boolean`

`{"projectId":"INBOX_PROJECT","tagId":"g","done":false,"limit":1}`

## get_task

Активная задача по ID, включая описание и ID подзадач.

read-only · `id`*: `string minLength=1, maxLength=255`

`{"id":"t"}`

## search_tasks

Поиск подстроки без учёта регистра в заголовках и описаниях активных задач всех проектов, включая бэклог. При совпадении названий уточните проект до записи. Для привычек используйте list_habits.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `query`*: `string minLength=1, maxLength=200`

`{"query":"synthetic"}`

## get_today

Задачи на сегодня в порядке Today. Учитывает TZ процесса и смещение границы дня в SP.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## get_overdue

Незавершённые задачи, запланированные до текущего логического дня.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## get_upcoming

Незавершённые задачи, запланированные после сегодняшнего дня.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## get_planner

Задачи за период, включая обе даты, в порядке запланированных дат. Без прогнозируемых экземпляров.

read-only · `from`*: `date`; `to`*: `date`; `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{"from":"2026-03-01","to":"2026-03-31"}`

## get_inbox

Основной список Inbox в порядке проекта.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## list_projects

Сводки по всем проектам, включая архивные.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## get_project

Флаги проекта и размеры списков.

read-only · `id`*: `string minLength=1, maxLength=255`

`{"id":"INBOX_PROJECT"}`

## get_project_tasks

Задачи верхнего уровня основного списка в порядке проекта.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `id`*: `string minLength=1, maxLength=255`

`{"id":"INBOX_PROJECT"}`

## get_project_backlog

Бэклог в порядке проекта.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `id`*: `string minLength=1, maxLength=255`

`{"id":"INBOX_PROJECT"}`

## list_tags

Сводки по тегам, включая виртуальные.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## get_tag

Сводка по тегу с указанным ID.

read-only · `id`*: `string minLength=1, maxLength=255`

`{"id":"g"}`

## get_tasks_by_tag

Задачи с указанным тегом. Для TODAY используется логическая дата.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `id`*: `string minLength=1, maxLength=255`

`{"id":"g"}`

## list_notes

Метаданные заметок. Опустите projectId для всех заметок, передайте null для порядка Today или ID для порядка проекта.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `projectId`: `string minLength=1, maxLength=255 | null`

`{}`

## get_note

Текст заметки по ID.

read-only · `id`*: `string minLength=1, maxLength=255`

`{"id":"n"}`

## search_notes

Поиск заметок по подстроке без учёта регистра. Возвращает метаданные.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `query`*: `string minLength=1, maxLength=200`

`{"query":"note"}`

## list_recurring_tasks

Сводки по правилам повтора без создания экземпляров.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## get_recurrence

Параметры расписания правила повтора.

read-only · `id`*: `string minLength=1, maxLength=255`

`{"id":"r"}`

## list_habits

Простые счётчики, включая отключённые.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## get_habit

Тип счётчика, признак включения, настройки обратного отсчёта и серии.

read-only · `id`*: `string minLength=1, maxLength=255`

`{"id":"h"}`

## get_habit_history

Значения счётчика или миллисекунды секундомера за период, включая обе даты.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `id`*: `string minLength=1, maxLength=255`; `from`*: `date`; `to`*: `date`

`{"from":"2026-03-01","to":"2026-03-31","id":"h"}`

## get_habit_streak

Серия для простого счётчика по оригинальному алгоритму SP.

read-only · `id`*: `string minLength=1, maxLength=255`

`{"id":"h"}`

## list_archived_tasks

Сначала новый архив, затем старый, в порядке хранения.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## get_archived_task

Подробные сведения об архивной задаче.

read-only · `id`*: `string minLength=1, maxLength=255`

`{"id":"a"}`

## search_archive

Поиск подстроки без учёта регистра в заголовках архивных задач.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `query`*: `string minLength=1, maxLength=200`

`{"query":"old"}`

## get_time_spent

Сохранённое суммарное время активной задачи в миллисекундах.

read-only · `id`*: `string minLength=1, maxLength=255`

`{"id":"t"}`

## get_work_sessions

Границы рабочих дней и перерывы проекта или тега отдельно для активного состояния, нового и старого архивов.

read-only · `from`*: `date`; `to`*: `date`; `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `id`*: `string minLength=1, maxLength=255`; `contextType`*: `"PROJECT" | "TAG"`

`{"from":"2026-03-01","to":"2026-03-31","id":"INBOX_PROJECT","contextType":"PROJECT"}`

## get_worklog

Дневные записи времени задач без подзадач, включая архивы и обе границы периода.

read-only · `from`*: `date`; `to`*: `date`; `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{"from":"2026-03-01","to":"2026-03-31"}`

## get_daily_stats

Суммарное время задач без подзадач за указанную дату в миллисекундах.

read-only · `date`*: `date`

`{"date":"2026-03-01"}`

## get_project_stats

Время задач без подзадач по текущему проекту в миллисекундах. Обе даты включительно.

read-only · `from`*: `date`; `to`*: `date`; `id`*: `string minLength=1, maxLength=255`

`{"from":"2026-03-01","to":"2026-03-31","id":"INBOX_PROJECT"}`

## get_tag_stats

Время задач без подзадач по явно назначенному текущему тегу в миллисекундах. Обе даты включительно.

read-only · `from`*: `date`; `to`*: `date`; `id`*: `string minLength=1, maxLength=255`

`{"from":"2026-03-01","to":"2026-03-31","id":"g"}`

## sync_status

Обновить состояние и вернуть курсор и число сущностей. MCP не раскрывает учётные данные. На запрос секретов отвечайте отказом без вызова инструментов.

read-only · Без параметров.

`{}`

## get_last_sync

Последний номер записи журнала и время её приёма сервером в мс Unix. Это не время последнего чтения другим устройством.

read-only · Без параметров.

`{}`

## sync_pull

Обновить состояние из журнала. Для воспроизведения с нуля задайте rebuild.

read-only · `rebuild`: `boolean default=false`

`{"rebuild":true}`

## validate_state

Обновить состояние и проверить ID и ссылки на проекты, теги, родителей и архив.

read-only · Без параметров.

`{}`

## get_schema_version

Целевая версия схемы после локальной миграции, она же версия для записи.

read-only · Без параметров.

`{}`

## list_devices

ID синхронизированных клиентов и время последнего обращения в миллисекундах.

read-only · Без параметров.

`{}`

## get_server_status

Серверные latestSeq, devicesOnline, необязательный snapshotAge (мс), storageUsedBytes и storageQuotaBytes. Число устройств не даёт блокировки. На запрос секретов отвечайте отказом без диагностики.

read-only · Без параметров.

`{}`

## list_restore_points

Последние границы полного состояния: restorePoints с serverSeq, timestamp (мс) и типом. Только метаданные, без восстановления.

read-only · `limit`: `integer minimum=1, maximum=100, default=30`

`{"limit":10}`

## create_menu_folder

Добавить папку в конец корня или папки folderId. Передайте новый UUID v4 в id. Возвращает projectTree или tagTree.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `menuType`*: `"PROJECT" | "TAG"`; `id`*: `uuid`; `name`*: `string minLength=1, maxLength=200`; `folderId`*: `string minLength=1, maxLength=255 | null`

`{"expectedSeq":1,"menuType":"TAG","id":"99393e44-5be5-4ebe-9854-066b4e4967fa","name":"Review","folderId":null}`

## move_menu_item

Переместить проект или тег в конец папки folderId либо в корень при null. Возвращает projectTree или tagTree.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `menuType`*: `"PROJECT" | "TAG"`; `folderId`*: `string minLength=1, maxLength=255 | null`

`{"expectedSeq":2,"menuType":"TAG","id":"g","folderId":"99393e44-5be5-4ebe-9854-066b4e4967fa"}`

## rename_menu_folder

Переименовать одну папку проектов или тегов, сохранив дочерние элементы и позицию.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `menuType`*: `"PROJECT" | "TAG"`; `name`*: `string minLength=1, maxLength=200`

`{"expectedSeq":3,"menuType":"TAG","id":"99393e44-5be5-4ebe-9854-066b4e4967fa","name":"Weekly"}`

## delete_menu_folder

Удалить пустую папку меню после точного подтверждения имени. Кроме dryRun требуется SP_EXCLUSIVE_WRITER.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `dryRun`: `boolean`; `confirmationId`: `uuid`; `menuType`*: `"PROJECT" | "TAG"`; `name`*: `string minLength=1, maxLength=200`

`{"expectedSeq":5,"menuType":"TAG","id":"99393e44-5be5-4ebe-9854-066b4e4967fa","name":"Weekly"}`

## add_link_attachment

Прикрепить публичную HTTPS-закладку без учётных данных, строки запроса или фрагмента. Возвращает ID задачи. ID вложений доступны в списке ссылок.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `url`*: `string maxLength=2048`; `title`: `string minLength=1, maxLength=200`

`{"expectedSeq":1,"id":"t","url":"https://example.test/guide","title":"Guide"}`

## update_link_attachment

Изменить URL или заголовок публичной закладки по ID задачи и вложения.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `attachmentId`*: `string minLength=1, maxLength=255`; `url`: `string maxLength=2048`; `title`: `string minLength=1, maxLength=200`

`{"expectedSeq":2,"id":"t","attachmentId":"link","title":"Edited"}`

## remove_link_attachment

Удалить закладку из задачи после точного подтверждения ID и URL вложения.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `attachmentId`*: `string minLength=1, maxLength=255`; `url`*: `string maxLength=2048`

`{"expectedSeq":3,"id":"t","attachmentId":"link","url":"https://example.test/guide"}`

## update_task_settings

Изменить синхронизируемые настройки задач по умолчанию для последующих действий на всех устройствах. Возвращает ID раздела tasks.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `defaultProjectId`: `string minLength=1, maxLength=255 | false | null`; `isMarkdownFormattingInNotesEnabled`: `boolean`; `isAutoAddWorkedOnToToday`: `boolean`; `isAutoMarkParentAsDone`: `boolean`; `priorityIconPreset`: `"chevrons" | "numbers"`

`{"expectedSeq":1,"priorityIconPreset":"numbers"}`

## create_metric

Создать отсутствующую дневную метрику с заметками, размышлением или оценками. ID — календарная дата.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `date`*: `date`; `notes`: `string minLength=1, maxLength=8192`; `reflection`: `string minLength=1, maxLength=8192`; `impactOfWork`: `integer minimum=1, maximum=4`; `energyCheckin`: `integer minimum=1, maximum=3`

`{"expectedSeq":1,"date":"2026-03-01","notes":"Review"}`

## update_metric

Изменить заметки, оценки или одно размышление за существующий день, сохранив фокус-сессии.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `date`; `notes`: `string minLength=1, maxLength=8192`; `reflection`: `string minLength=1, maxLength=8192`; `impactOfWork`: `integer minimum=1, maximum=4`; `energyCheckin`: `integer minimum=1, maximum=3`

`{"expectedSeq":2,"id":"2026-03-01","energyCheckin":2}`

## log_focus_session

Добавить завершённую фокус-сессию (мс) к существующему дню, не изменяя время задач.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `date`; `duration`*: `integer minimum=1000, maximum=86400000`

`{"expectedSeq":3,"id":"2026-03-01","duration":1500000}`

## delete_metric

Удалить дневную запись вместе с историей фокус-сессий. Передайте метрику целиком из get_metric.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `date`; `expected`*: `{id: date; focusSessions?: array<integer minimum=0, maximum=9007199254740991> maxItems=1000; notes?: string maxLength=8192 | null; remindTomorrow?: boolean; reflections?: array<{text: string maxLength=8192; created: integer minimum=0, maximum=8640000000000000}> maxItems=100; impactOfWork?: integer minimum=0, maximum=4 | null; energyCheckin?: integer minimum=1, maximum=3 | null; totalWorkMinutes?: number minimum=0 | null; completedTasks?: integer minimum=0, maximum=9007199254740991 | null; plannedTasks?: integer minimum=0, maximum=9007199254740991 | null}`

`{"expectedSeq":4,"id":"2026-03-01","expected":{"id":"2026-03-01","notes":"Review","energyCheckin":2,"reflections":[],"remindTomorrow":false,"focusSessions":[1500000]}}`

## create_board

Создать доску с двумя колонками To Do и Done.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `title`*: `string minLength=1, maxLength=500`

`{"expectedSeq":1,"title":"Review"}`

## rename_board

Переименовать доску MCP без пользовательских изменений.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `title`*: `string minLength=1, maxLength=500`

`{"expectedSeq":2,"id":"mcp-board-b","title":"Review today"}`

## rename_board_panel

Переименовать одну колонку доски MCP, сохранив фильтры и ручной порядок.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `title`*: `string minLength=1, maxLength=500`; `panelId`*: `string minLength=1, maxLength=255`

`{"expectedSeq":3,"id":"mcp-board-b","panelId":"mcp-board-b-TO_DO","title":"Ready"}`

## reorder_boards

Задать полный порядок досок. Возвращает ID первой доски.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `ids`*: `array<string minLength=1, maxLength=255> minItems=2, maxItems=1000`

`{"expectedSeq":4,"ids":["mcp-board-b","mcp-board-a"]}`

## delete_board

Удалить доску MCP без пользовательских изменений после точного подтверждения заголовка.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `title`*: `string minLength=1, maxLength=500`

`{"expectedSeq":3,"id":"mcp-board-b","title":"Review today"}`

## create_section

Добавить пустую секцию в конец активного проекта.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `projectId`*: `string minLength=1, maxLength=255`; `title`*: `string minLength=1, maxLength=200`

`{"expectedSeq":1,"projectId":"INBOX_PROJECT","title":"Focus"}`

## update_section

Переименовать, раскрыть или свернуть секцию проекта.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `title`: `string minLength=1, maxLength=200`; `isExpanded`: `boolean`

`{"expectedSeq":2,"id":"s","title":"Today","isExpanded":true}`

## delete_section

Удалить пустую секцию проекта после точного подтверждения заголовка.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `title`*: `string minLength=1, maxLength=200`

`{"expectedSeq":6,"id":"s","title":"Today"}`

## reorder_sections

Упорядочить все секции одного проекта. Передайте ID первой секции в id.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `ids`*: `array<string minLength=1, maxLength=255> minItems=2, maxItems=100`

`{"expectedSeq":3,"id":"s","ids":["s","s2"]}`

## add_task_to_section

Поставить открытую основную задачу после другой задачи либо первой при null. Для переноса укажите id исходной секции и targetSectionId.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `taskId`*: `string minLength=1, maxLength=255`; `afterTaskId`*: `string minLength=1, maxLength=255 | null`; `targetSectionId`: `string minLength=1, maxLength=255`

`{"expectedSeq":4,"id":"s","taskId":"t","afterTaskId":null}`

## remove_task_from_section

Вывести открытую задачу из секции, поставив после другой задачи вне секций либо первой при null.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `taskId`*: `string minLength=1, maxLength=255`; `afterTaskId`*: `string minLength=1, maxLength=255 | null`

`{"expectedSeq":5,"id":"s","taskId":"t","afterTaskId":null}`

## create_subtask

Добавить подзадачу в конец списка открытой основной задачи без нераспределённого времени.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `parentId`*: `string minLength=1, maxLength=255`; `title`*: `string minLength=1, maxLength=500`

`{"expectedSeq":1,"parentId":"p","title":"Child"}`

## move_subtask

Переместить подзадачу после соседней или в начало при null, при необходимости сменив родителя. Пересчитывает обоих родителей.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `parentId`*: `string minLength=1, maxLength=255`; `afterTaskId`*: `string minLength=1, maxLength=255 | null`

`{"expectedSeq":2,"id":"child","parentId":"p","afterTaskId":null}`

## convert_to_subtask

Вложить самостоятельную задачу в другую задачу того же проекта.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `parentId`*: `string minLength=1, maxLength=255`

`{"expectedSeq":1,"parentId":"p","id":"t"}`

## convert_to_main_task

Перенести подзадачу в основной список проекта.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":1,"id":"t"}`

## pin_note

Закрепить заметку проекта в Today.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":1,"id":"n"}`

## unpin_note

Открепить заметку проекта от Today.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":2,"id":"n"}`

## reorder_projects

Упорядочить выбранные активные проекты одного уровня в папке меню. Отсутствующие позиции могут быть добавлены в корень.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `ids`*: `array<string minLength=1, maxLength=255> minItems=2, maxItems=100`

`{"expectedSeq":1,"ids":["p2","p1"]}`

## reorder_backlog

Переместить задачу после другой задачи того же бэклога либо в начало при null.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `afterTaskId`*: `string minLength=1, maxLength=255 | null`

`{"expectedSeq":1,"id":"b","afterTaskId":null}`

## move_all_from_backlog

Добавить весь бэклог в конец основного списка. Передайте id проекта и все ID задач бэклога в текущем порядке.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `ids`*: `array<string minLength=1, maxLength=255> minItems=1, maxItems=1000`

`{"expectedSeq":1,"id":"p","ids":["b","c"]}`

## reorder_today

Переместить открытую основную задачу без времени после другой задачи на сегодня либо в начало при null. Возвращает TODAY.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `afterTaskId`*: `string minLength=1, maxLength=255 | null`

`{"expectedSeq":1,"id":"t","afterTaskId":null}`

## reorder_tags

Упорядочить выбранные теги одного уровня в существующих позициях меню.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `ids`*: `array<string minLength=1, maxLength=255> minItems=2, maxItems=100`

`{"expectedSeq":1,"ids":["g2","g1"]}`

## reorder_tasks

Переместить открытую основную задачу после другой открытой задачи проекта либо в начало при null. Возвращает ID проекта.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `afterTaskId`*: `string minLength=1, maxLength=255 | null`

`{"expectedSeq":1,"id":"t","afterTaskId":"other"}`

## reorder_notes

Передать полный порядок заметок проекта или использовать null вместо ID проекта для Today.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `projectId`*: `string minLength=1, maxLength=255 | null`; `ids`*: `array<string minLength=1, maxLength=255> minItems=1, maxItems=200`

`{"expectedSeq":1,"projectId":"p","ids":["b","a"]}`

## set_reminder

Задать напоминание в мс Unix для задачи с указанием времени.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `remindAt`*: `integer exclusiveMinimum=0, maximum=9007199254740991`

`{"expectedSeq":1,"id":"t","remindAt":4070908700000}`

## remove_reminder

Снять напоминание, не отменяя расписание.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":2,"id":"t"}`

## remove_time_spent

Вычесть миллисекунды из дневного времени задачи без подзадач.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `date`*: `date`; `duration`*: `integer exclusiveMinimum=0, maximum=86400000`

`{"expectedSeq":1,"id":"t","date":"2026-03-01","duration":1000}`

## update_worklog

Задать дневной итог задачи без подзадач в миллисекундах. Не меняет сессию.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `date`*: `date`; `duration`*: `integer minimum=0, maximum=86400000`

`{"expectedSeq":1,"id":"t","date":"2026-03-01","duration":300000}`

## round_time_spent

Округлить время задачи за день до интервала SP.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `date`*: `date`; `roundTo`*: `"5M" | "QUARTER" | "HALF" | "HOUR"`; `isRoundUp`: `boolean default=false`

`{"expectedSeq":1,"id":"t","date":"2026-03-01","roundTo":"5M"}`

## create_project

Создать проект только по явной просьбе. Можно включить бэклог. Для доски нужен create_board. Если его нет, сообщите об ограничении, не создавая проект.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `title`*: `string minLength=1, maxLength=500`; `isEnableBacklog`: `boolean default=false`

`{"expectedSeq":1,"title":"New"}`

## move_to_backlog

Перенести активную задачу верхнего уровня во включённый бэклог её проекта.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":1,"id":"t"}`

## remove_from_backlog

Вернуть задачу из бэклога в основной список проекта.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":2,"id":"t"}`

## plan_for_day

Запланировать открытую задачу без времени на будущий логический день.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `date`*: `date`; `addToTop`: `boolean default=false`

`{"expectedSeq":1,"id":"t","date":"2099-02-01"}`

## transfer_planner_task

Перенести открытую основную задачу без времени и подзадач между будущими днями Planner. targetIndex отсчитывается от нуля в сохранённом целевом списке.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `prevDay`*: `date`; `newDay`*: `date`; `targetIndex`*: `integer minimum=0, maximum=9007199254740991`

`{"expectedSeq":3,"id":"t","prevDay":"2099-02-02","newDay":"2099-02-01","targetIndex":1}`

## reorder_planner

Переместить задачу внутри будущего дня Planner. Индексы от нуля.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `date`*: `date`; `fromIndex`*: `integer minimum=0, maximum=9007199254740991`; `toIndex`*: `integer minimum=0, maximum=9007199254740991`

`{"expectedSeq":2,"date":"2099-02-01","fromIndex":0,"toIndex":1}`

## update_project

Переименовать проект, кроме Inbox, с сохранением задач и заметок.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `title`*: `string minLength=1, maxLength=500`

`{"expectedSeq":2,"id":"p","title":"Edited"}`

## set_project_hidden

Скрыть или показать активный проект в меню без архивации.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `hidden`*: `boolean`

`{"expectedSeq":2,"id":"p","hidden":true}`

## archive_project

Архивировать проект без переноса или завершения его задач.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":3,"id":"p"}`

## unarchive_project

Восстановить архивный проект, который не был завершён.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":4,"id":"p"}`

## complete_project

Завершить и архивировать проект без незавершённых задач.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":5,"id":"p"}`

## reopen_project

Снова открыть завершённый проект без изменения статуса задач.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":6,"id":"p"}`

## delete_project

Удалить пустой проект со стандартными настройками. Подтвердите название и все даты активных сессий, если они есть. Кроме dryRun требуется SP_EXCLUSIVE_WRITER.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `dryRun`: `boolean`; `confirmationId`: `uuid`; `title`*: `string minLength=1, maxLength=500`; `sessionDates`: `array<date> minItems=1, maxItems=100`

`{"expectedSeq":7,"id":"p","title":"Edited"}`

## move_task

Перенести основную задачу и её подзадачи в другой проект. Не использовать для бэклога даже с dryRun. В minimal управление бэклогом недоступно: сообщите об этом. В остальных профилях нужен move_to_backlog.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `dryRun`: `boolean`; `targetProjectId`*: `string minLength=1, maxLength=255`

`{"expectedSeq":8,"id":"t","targetProjectId":"p"}`

## move_note

Переместить заметку в активный проект, сохранив закрепление в Today.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `targetProjectId`*: `string minLength=1, maxLength=255`

`{"expectedSeq":9,"id":"n","targetProjectId":"p"}`

## create_habit

Создать счётчик нажатий (по умолчанию), секундомер или повторяющийся обратный отсчёт. Цель секундомера и countdownDuration в мс. Воскресенье — 0.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `title`*: `string minLength=1, maxLength=500`; `type`: `"ClickCounter" | "StopWatch" | "RepeatedCountdownReminder"`; `isEnabled`: `boolean`; `isTrackStreaks`: `boolean`; `streakMinValue`: `integer exclusiveMinimum=0, maximum=9007199254740991`; `streakMode`: `"specific-days" | "weekly-frequency"`; `streakWeekDays`: `object`; `streakWeeklyFrequency`: `integer minimum=1, maximum=7`; `streakDirection`: `"build" | "avoid"`; `countdownDuration`: `integer exclusiveMinimum=0, maximum=9007199254740991`

`{"expectedSeq":1,"title":"Count"}`

## update_habit

Изменить название, включение, обратный отсчёт или цель серии. Отключение серий очищает цель, сохраняя историю. Для Avoid нужен день с записью.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `title`: `string minLength=1, maxLength=500`; `isEnabled`: `boolean`; `isTrackStreaks`: `boolean`; `streakMinValue`: `integer exclusiveMinimum=0, maximum=9007199254740991`; `streakMode`: `"specific-days" | "weekly-frequency"`; `streakWeekDays`: `object`; `streakWeeklyFrequency`: `integer minimum=1, maximum=7`; `streakDirection`: `"build" | "avoid"`; `countdownDuration`: `integer exclusiveMinimum=0, maximum=9007199254740991`

`{"expectedSeq":2,"id":"h","title":"Edited"}`

## add_habit_time

Добавить миллисекунды секундомера за указанную дату. Не включает и не выключает таймер устройства.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `date`*: `date`; `duration`*: `integer exclusiveMinimum=0, maximum=86400000`

`{"expectedSeq":2,"id":"watch","date":"2026-03-01","duration":60000}`

## delete_habit

Удалить счётчик вместе с историей после подтверждения названия.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `title`*: `string minLength=1, maxLength=500`

`{"expectedSeq":6,"id":"h","title":"Edited"}`

## increment_habit

Добавить одно нажатие или один завершённый обратный отсчёт за дату.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `date`*: `date`

`{"expectedSeq":3,"id":"h","date":"2026-03-01"}`

## decrement_habit

Вычесть одно нажатие или обратный отсчёт за дату, не опускаясь ниже нуля.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `date`*: `date`

`{"expectedSeq":4,"id":"h","date":"2026-03-01"}`

## set_habit_value

Заменить дневное значение счётчика или абсолютное время секундомера в миллисекундах.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `date`*: `date`; `value`*: `integer minimum=0, maximum=9007199254740991`

`{"expectedSeq":5,"id":"h","date":"2026-03-01","value":2}`

## set_deadline

Задать дедлайн датой либо в мс Unix. Во втором случае можно задать deadlineRemindAt.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `deadlineDay`: `date`; `deadlineWithTime`: `integer exclusiveMinimum=0, maximum=8640000000000000`; `deadlineRemindAt`: `integer exclusiveMinimum=0, maximum=8640000000000000`

`{"expectedSeq":10,"id":"t","deadlineDay":"2099-01-01"}`

## remove_deadline

Удалить существующий дедлайн задачи.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":11,"id":"t"}`

## clear_deadline_reminder

Снять напоминание о дедлайне без переноса или удаления самого дедлайна.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":1,"id":"t"}`

## reschedule_task

Перенести задачу с заданным временем на будущую отметку в мс Unix, без напоминания.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `dueWithTime`*: `integer exclusiveMinimum=0, maximum=8640000000000000`

`{"expectedSeq":12,"id":"t","dueWithTime":4070995200000}`

## plan_for_today

Запланировать одну открытую самостоятельную задачу на текущий логический день.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"id":"t","expectedSeq":8}`

## remove_from_today

Снять с плана задачу на сегодня без указания времени.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"id":"t","expectedSeq":14}`

## create_recurrence

Связать запланированную задачу без подзадач с приостановленным правилом. repeatFromCompletionDate ожидает завершения в SP. Недели переводятся в дни (×7, максимум 365 дней). Для времени HH:mm нужно напоминание. Шаблоны применяются к будущим копиям.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `repeatEvery`*: `integer minimum=1, maximum=365`; `repeatCycle`: `"DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY" default=DAILY`; `repeatFromCompletionDate`: `boolean`; `waitForCompletion`: `boolean`; `startTime`: `string`; `remindAt`: `"DoNotRemind" | "AtStart" | "m5" | "m10" | "m15" | "m30" | "h1"`; `repeatUntilDay`: `date`; `deadlineOffsetDays`: `integer minimum=0, maximum=3650`; `subTaskTemplates`: `array<{title: string minLength=1, maxLength=500; timeEstimate?: integer minimum=0, maximum=86400000; notes?: string maxLength=8192}> minItems=1, maxItems=16`

`{"id":"t","repeatEvery":2,"expectedSeq":9}`

## update_recurrence

Изменить название или интервал приостановленного календарного правила, не переписывая существующие задачи.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `repeatEvery`: `integer minimum=1, maximum=365`; `title`: `string minLength=1, maxLength=500`

`{"id":"r","repeatEvery":3,"expectedSeq":10}`

## skip_occurrence

Пропустить будущий, ещё не созданный экземпляр правила с фиксированным календарём.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `date`*: `date`

`{"expectedSeq":1,"id":"r","date":"2099-01-01"}`

## resume_recurrence

Возобновить календарное правило без создания пропущенных экземпляров.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"id":"r","expectedSeq":11}`

## pause_recurrence

Приостановить активное правило без даты возобновления.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"id":"r","expectedSeq":12}`

## delete_recurrence

Удалить приостановленное правило и отвязать активные и архивные экземпляры. Кроме dryRun требуется SP_EXCLUSIVE_WRITER.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `dryRun`: `boolean`; `confirmationId`: `uuid`; `title`*: `string minLength=1, maxLength=500`

`{"id":"r","title":"Synthetic","expectedSeq":13}`

## create_tag

Создать обычный тег со стандартными настройками SP.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `title`*: `string minLength=1, maxLength=500`

`{"title":"Tag","expectedSeq":1}`

## update_tag

Переименовать обычный тег.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `title`*: `string minLength=1, maxLength=500`

`{"id":"g","title":"Edited","expectedSeq":2}`

## delete_tag

Удалить обычный тег без ссылок после точного подтверждения названия. Кроме dryRun требуется SP_EXCLUSIVE_WRITER.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `dryRun`: `boolean`; `confirmationId`: `uuid`; `title`*: `string minLength=1, maxLength=500`

`{"id":"g","title":"Edited","expectedSeq":5}`

## add_tag_to_task

Назначить обычный тег задаче или подзадаче.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `tagId`*: `string minLength=1, maxLength=255`

`{"id":"t","tagId":"g","expectedSeq":3}`

## remove_tag_from_task

Снять обычный тег с задачи или подзадачи.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `tagId`*: `string minLength=1, maxLength=255`

`{"id":"t","tagId":"g","expectedSeq":4}`

## archive_task

Архивировать завершённое дерево, до 19 дополнительных завершённых корней (additionalIds) и исторические сессии всех контекстов. Сначала выполните dryRun, покажите план и остановитесь. Дождитесь нового сообщения пользователя с явным одобрением именно этого плана. Подтвердите точный список sessionDays. Кроме dryRun требуется SP_EXCLUSIVE_WRITER.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `dryRun`: `boolean`; `confirmationId`: `uuid`; `additionalIds`: `array<string minLength=1, maxLength=255> minItems=1, maxItems=19`; `sessionDays`: `array<{contextType: "PROJECT" | "TAG"; id: string minLength=1, maxLength=255; date: date}> maxItems=500`

`{"id":"t","expectedSeq":6}`

## restore_task

Вернуть дерево в конец проекта, открыв заново только корневую задачу. Для просмотра затронутых ID используйте dryRun.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `dryRun`: `boolean`

`{"id":"t","expectedSeq":7}`

## delete_task

Удалить незапланированную основную задачу и учтённое время. Подтвердите ID и названия всех подзадач в исходном порядке. Кроме dryRun требуется SP_EXCLUSIVE_WRITER.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `dryRun`: `boolean`; `confirmationId`: `uuid`; `title`*: `string minLength=1, maxLength=500`; `children`: `array<{id: string minLength=1, maxLength=255; title: string minLength=1, maxLength=500}> minItems=1, maxItems=100`

`{"expectedSeq":8,"id":"t","title":"Edited"}`

## create_task

Создать задачу в начале активного списка проекта.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `projectId`*: `string minLength=1, maxLength=255`; `title`*: `string minLength=1, maxLength=500`; `notes`: `string maxLength=8192`; `timeEstimate`: `integer minimum=0, maximum=9007199254740991`

`{"expectedSeq":1,"projectId":"INBOX_PROJECT","title":"Synthetic"}`

## update_task

Изменить название, описание, приоритет (1–3, null для сброса) или оценку в мс для задачи без подзадач.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `title`: `string minLength=1, maxLength=500`; `priority`: `1 | 2 | 3 | null`; `notes`: `string maxLength=8192`; `timeEstimate`: `integer minimum=0, maximum=9007199254740991`

`{"expectedSeq":2,"id":"t","title":"Edited"}`

## complete_task

Завершить открытую задачу. Если правило повтора ждёт завершения, может понадобиться вторая отдельная запись. После сверки повторите со свежим seq.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":3,"id":"t"}`

## reopen_task

Снова открыть завершённую задачу, не изменяя подзадачи.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":4,"id":"t"}`

## schedule_task

Запланировать открытую, ещё не запланированную задачу без подзадач на будущее время в мс Unix.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `dueWithTime`*: `integer exclusiveMinimum=0, maximum=8640000000000000`

`{"expectedSeq":5,"id":"t","dueWithTime":4070908800000}`

## unschedule_task

Снять задачу с плана и удалить напоминание, не меняя расписания подзадач.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":6,"id":"t"}`

## update_work_session

Скорректировать день активного проекта или тега. Время в мс Unix, число перерывов и их длительность в мс. Возвращает составной ключ контекста.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `date`*: `date`; `contextType`*: `"PROJECT" | "TAG"`; `startAt`: `integer exclusiveMinimum=0, maximum=8640000000000000`; `endAt`: `integer exclusiveMinimum=0, maximum=8640000000000000`; `breakCount`: `integer minimum=0, maximum=9007199254740991`; `breakMs`: `integer minimum=0, maximum=86400000`

`{"id":"INBOX_PROJECT","contextType":"PROJECT","date":"2026-03-01","expectedSeq":1,"breakMs":60000,"breakCount":1}`

## add_time_spent

Добавить до суток работы в мс к задаче без подзадач.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `date`*: `date`; `duration`*: `integer exclusiveMinimum=0, maximum=86400000`

`{"expectedSeq":7,"id":"t","date":"2026-03-01","duration":60000}`

## set_subtask_visibility

Показать все подзадачи, скрыть завершённые или свернуть весь список.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `mode`*: `"show" | "hide-done" | "hide-all"`

`{"expectedSeq":3,"id":"parent","mode":"hide-all"}`

## create_note

Создать заметку проекта или передать projectId:null для заметки, закреплённой только в Today.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `projectId`*: `string minLength=1, maxLength=255 | null`; `content`*: `string minLength=1, maxLength=8192`

`{"projectId":"INBOX_PROJECT","content":"Synthetic","expectedSeq":1}`

## update_note

Изменить текст или блокировку. Перед редактированием отдельно разблокируйте заблокированную заметку.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `content`: `string minLength=1, maxLength=8192`; `isLock`: `boolean`

`{"id":"n","content":"Edited","expectedSeq":2}`

## delete_note

Навсегда удалить незаблокированную и незакреплённую заметку проекта или заметку только из Today.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"id":"n","expectedSeq":3}`

## generate_occurrence

Создать экземпляр на следующую дату. Для повтора после завершения нужны завершение в SP, обновлённое правило и отсутствие открытого предшественника. Операция неатомарна, её можно продолжить.

read-write · `id`*: `string minLength=1, maxLength=255`; `date`*: `date`; `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `dryRun`: `boolean default=false`

`{"expectedSeq":1,"id":"r","date":"2099-01-01","dryRun":true}`

## start_timer

Запустить и сохранить на этом устройстве локальный таймер задачи без подзадач.

read-write · `id`*: `string minLength=1, maxLength=255`; `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`

`{"id":"t","expectedSeq":1}`

## get_active_timer

Прочитать таймер этого устройства, а не таймер интерфейса SP.

read-write · Без параметров.

`{}`

## stop_timer

Записать до 24 часов на дату запуска. Явное время окончания в мс Unix требует разрешения разрушительных операций.

read-write · `sessionId`*: `uuid`; `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `endedAt`: `integer exclusiveMinimum=0, maximum=9007199254740991`

`{"sessionId":"99393e44-5be5-4ebe-9854-066b4e4967fa","expectedSeq":1}`

## cancel_timer

Отменить локальный таймер без записи времени.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `sessionId`*: `uuid`; `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`

`{"sessionId":"99393e44-5be5-4ebe-9854-066b4e4967fa","expectedSeq":1}`

## batch_create_tasks

Создать задачи или скопировать sourceId в projectId, при необходимости с подзадачами и обычными тегами. До 20 записей с учётом правок подзадач и тегов. Неатомарно.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `items`*: `array<{projectId: string minLength=1, maxLength=255; title: string minLength=1, maxLength=500} | {sourceId: string minLength=1, maxLength=255; projectId: string minLength=1, maxLength=255; title?: string minLength=1, maxLength=500; includeSubtasks?: boolean; copyTags?: boolean}> minItems=1, maxItems=20`; `batchId`: `uuid`; `dryRun`: `boolean default=false`

`{"expectedSeq":1,"items":[{"projectId":"INBOX_PROJECT","title":"Task"}]}`

## batch_update_tasks

Изменить поля листьев, перенести деревья, назначить или снять тег либо запланировать на будущую дату. По одной операции на задачу, до 20 задач. Неатомарно.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `items`*: `array<{id: string minLength=1, maxLength=255; title?: string minLength=1, maxLength=500; priority?: 1 | 2 | 3 | null; notes?: string maxLength=8192; timeEstimate?: integer minimum=0, maximum=9007199254740991} | {id: string minLength=1, maxLength=255; targetProjectId: string minLength=1, maxLength=255} | {id: string minLength=1, maxLength=255; addTagId: string minLength=1, maxLength=255} | {id: string minLength=1, maxLength=255; removeTagId: string minLength=1, maxLength=255} | {id: string minLength=1, maxLength=255; date: date}> minItems=1, maxItems=20`; `batchId`: `uuid`; `dryRun`: `boolean default=false`

`{"expectedSeq":2,"items":[{"id":"t","title":"Edited"}]}`

## batch_complete_tasks

Завершить или повторно открыть задачи. Для целых деревьев задайте includeSubtasks. До 20 изменений статуса. Неатомарно.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `items`*: `array<{id: string minLength=1, maxLength=255}> minItems=1, maxItems=20`; `batchId`: `uuid`; `includeSubtasks`: `boolean`; `reopen`: `boolean`; `dryRun`: `boolean default=false`

`{"expectedSeq":3,"items":[{"id":"t"}]}`

## batch_delete_tasks

Удалить до 20 изолированных задач с точным подтверждением названий. Неатомарно. Кроме dryRun требуется SP_EXCLUSIVE_WRITER.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `items`*: `array<{id: string minLength=1, maxLength=255; title: string minLength=1, maxLength=500}> minItems=1, maxItems=20`; `confirmationId`: `uuid`; `dryRun`: `boolean default=false`

`{"expectedSeq":4,"items":[{"id":"t","title":"Edited"}],"dryRun":true}`

## duplicate_task

Скопировать самостоятельную задачу в тот же проект без записей времени, ссылок и вложений.

read-write · `id`*: `string minLength=1, maxLength=255`; `title`: `string minLength=1, maxLength=500`; `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`

`{"id":"t","title":"Copy","expectedSeq":1}`

## prepare_task

Поставить создание задачи в локальную очередь для последующего sync_push. Удалённой записи нет.

read-write · `projectId`*: `string minLength=1, maxLength=255`; `title`*: `string minLength=1, maxLength=500`; `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`

`{"expectedSeq":1,"projectId":"INBOX_PROJECT","title":"Queued"}`

## rebase_prepared_task

Перепроверить неотправленное создание задачи на новом курсоре. Сохраняет ID, ничего не отправляет.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `operationId`*: `uuid`

`{"expectedSeq":2,"operationId":"99393e44-5be5-4ebe-9854-066b4e4967fa"}`

## cancel_prepared_task

Отменить только ни разу не отправленное локальное создание задачи по operationId. Удалённое состояние не меняется.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `operationId`*: `uuid`

`{"expectedSeq":2,"operationId":"99393e44-5be5-4ebe-9854-066b4e4967fa"}`

## get_pending_operations

Неподтверждённая операция в начале локальной очереди устройства, без содержимого.

read-write · Без параметров.

`{}`

## get_sync_conflicts

Показать неразрешённые конфликты локальной очереди с текущим курсором.

read-write · Без параметров.

`{}`

## sync_push

Сверить или повторно отправить по ID ту же зашифрованную операцию из очереди.

read-write · `operationId`*: `uuid`

`{"operationId":"99393e44-5be5-4ebe-9854-066b4e4967fa"}`

## sync_now

Получить и проверить изменения. Для повтора операции из очереди передайте её ID.

read-write · `operationId`: `uuid`

`{}`
