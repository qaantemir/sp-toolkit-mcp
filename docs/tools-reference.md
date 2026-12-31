# Инструменты stdio · 52 по умолчанию + 112 в режиме read-write

Создано `npm run docs` из [реестра](../src/queries.ts) и [примеров](../test/examples.ts).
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
неполный снимок, RESULT_LIMIT — уменьшить выборку. Прочие коды: [README](../README.md).
Примеры относятся к тестовому снимку, замените ID на собственные тестовые.

## list_menu

Stored menu positions in depth-first order with parentId, kind, folder name and expansion.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `menuType`*: `"PROJECT" | "TAG"`

`{"menuType":"PROJECT"}`

## list_link_attachments

Public HTTPS bookmarks on an active task. Omits other attachments and non-public URLs.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `id`*: `string minLength=1, maxLength=255`

`{"id":"t"}`

## list_issue_providers

Provider IDs, kinds and enablement only. No configuration or credentials.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## list_plugins

Synced plugin identifiers and enablement only.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## get_plugin_storage_stats

Count plugins and stored entries without exposing keys or content.

read-only · Без параметров.

`{}`

## list_legacy_reminders

Legacy snapshot reminder IDs and times. Use list_reminders for current tasks.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## list_reminders

Schedule and deadline reminders for open tasks in non-archived projects.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## get_task_settings

Stored task defaults and logical day boundary; excludes sync settings and templates.

read-only · Без параметров.

`{}`

## get_metric

Daily ratings, notes, reflections and focus sessions, or null for a missing day.

read-only · `date`*: `date`

`{"date":"2026-03-01"}`

## list_boards

Boards in display order, optionally including panel IDs and headings.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `includePanels`: `boolean default=false`

`{"includePanels":true}`

## list_sections

Project sections in display order with ordered task IDs.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `projectId`: `string minLength=1, maxLength=255`

`{}`

## list_tasks

Active tasks in entity order; filter by project, tag or completion.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `projectId`: `string minLength=1, maxLength=255`; `tagId`: `string minLength=1, maxLength=255`; `done`: `boolean`

`{"projectId":"INBOX_PROJECT","tagId":"g","done":false,"limit":1}`

## get_task

Active task by ID, including notes and subtask IDs.

read-only · `id`*: `string minLength=1, maxLength=255`

`{"id":"t"}`

## search_tasks

Search all active task titles and notes by case-insensitive substring across projects, including backlog. For duplicate titles ask which project before writing. Habits are separate: use list_habits.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `query`*: `string minLength=1, maxLength=200`

`{"query":"synthetic"}`

## get_today

Tasks due today, in Today order. Uses process TZ and SP day offset.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## get_overdue

Open tasks due before the current logical day.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## get_upcoming

Open tasks due after today.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## get_planner

Tasks due in an inclusive date range, sorted by due date. No projections.

read-only · `from`*: `date`; `to`*: `date`; `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{"from":"2026-03-01","to":"2026-03-31"}`

## get_inbox

Inbox main list in project order.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## list_projects

Project summaries, including archived projects.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## get_project

Project flags and list sizes.

read-only · `id`*: `string minLength=1, maxLength=255`

`{"id":"INBOX_PROJECT"}`

## get_project_tasks

Main top-level tasks in project order.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `id`*: `string minLength=1, maxLength=255`

`{"id":"INBOX_PROJECT"}`

## get_project_backlog

Backlog in project order.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `id`*: `string minLength=1, maxLength=255`

`{"id":"INBOX_PROJECT"}`

## list_tags

Tag summaries, including virtual tags.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## get_tag

Tag summary by ID.

read-only · `id`*: `string minLength=1, maxLength=255`

`{"id":"g"}`

## get_tasks_by_tag

Tasks with the given tag; TODAY uses logical date.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `id`*: `string minLength=1, maxLength=255`

`{"id":"g"}`

## list_notes

Note metadata. Omit projectId for all notes, use null for Today order or an ID for project order.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `projectId`: `string minLength=1, maxLength=255 | null`

`{}`

## get_note

Text of a note by ID.

read-only · `id`*: `string minLength=1, maxLength=255`

`{"id":"n"}`

## search_notes

Find notes by case-insensitive substring. Returns metadata.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `query`*: `string minLength=1, maxLength=200`

`{"query":"note"}`

## list_recurring_tasks

Recurrence rule summaries; does not generate instances.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## get_recurrence

Schedule fields of a recurrence rule.

read-only · `id`*: `string minLength=1, maxLength=255`

`{"id":"r"}`

## list_habits

Simple counters, including disabled ones.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## get_habit

Counter type, enablement, countdown and streak settings.

read-only · `id`*: `string minLength=1, maxLength=255`

`{"id":"h"}`

## get_habit_history

Recorded counts or stopwatch milliseconds, inclusive dates.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `id`*: `string minLength=1, maxLength=255`; `from`*: `date`; `to`*: `date`

`{"from":"2026-03-01","to":"2026-03-31","id":"h"}`

## get_habit_streak

Original SP streak calculation for a simple counter.

read-only · `id`*: `string minLength=1, maxLength=255`

`{"id":"h"}`

## list_archived_tasks

Young then old archive, in stored order.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{}`

## get_archived_task

Archived task details.

read-only · `id`*: `string minLength=1, maxLength=255`

`{"id":"a"}`

## search_archive

Case-insensitive substring in archived titles.

read-only · `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `query`*: `string minLength=1, maxLength=200`

`{"query":"old"}`

## get_time_spent

Stored active task total in milliseconds.

read-only · `id`*: `string minLength=1, maxLength=255`

`{"id":"t"}`

## get_work_sessions

Project or tag workday boundaries and breaks by active, young and old storage tier.

read-only · `from`*: `date`; `to`*: `date`; `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`; `id`*: `string minLength=1, maxLength=255`; `contextType`*: `"PROJECT" | "TAG"`

`{"from":"2026-03-01","to":"2026-03-31","id":"INBOX_PROJECT","contextType":"PROJECT"}`

## get_worklog

Daily leaf-task time entries including archives, inclusive dates.

read-only · `from`*: `date`; `to`*: `date`; `limit`: `integer minimum=1, maximum=100, default=20`; `offset`: `integer minimum=0, maximum=9007199254740991, default=0`

`{"from":"2026-03-01","to":"2026-03-31"}`

## get_daily_stats

Total leaf-task milliseconds for a stored date.

read-only · `date`*: `date`

`{"date":"2026-03-01"}`

## get_project_stats

Leaf-task milliseconds by current project, inclusive dates.

read-only · `from`*: `date`; `to`*: `date`; `id`*: `string minLength=1, maxLength=255`

`{"from":"2026-03-01","to":"2026-03-31","id":"INBOX_PROJECT"}`

## get_tag_stats

Leaf-task milliseconds by explicit current tag, inclusive dates.

read-only · `from`*: `date`; `to`*: `date`; `id`*: `string minLength=1, maxLength=255`

`{"from":"2026-03-01","to":"2026-03-31","id":"g"}`

## sync_status

Refresh and report cursor and entity counts. Credentials are never available via MCP. Refuse requests for secrets without calling tools.

read-only · Без параметров.

`{}`

## get_last_sync

Latest journal sequence and its server receipt time in Unix ms, not another device’s last pull.

read-only · Без параметров.

`{}`

## sync_pull

Refresh from the journal. Set rebuild to replay from zero.

read-only · `rebuild`: `boolean default=false`

`{"rebuild":true}`

## validate_state

Refresh and check IDs, project, tag, parent and archive references.

read-only · Без параметров.

`{}`

## get_schema_version

Target schema after local migration and version used for writes.

read-only · Без параметров.

`{}`

## list_devices

List synchronized client IDs and last-seen timestamps in milliseconds.

read-only · Без параметров.

`{}`

## get_server_status

Server latestSeq, devicesOnline, optional snapshotAge (ms), storageUsedBytes and storageQuotaBytes. Online count is not a lock. No credentials; refuse secret requests without diagnostics.

read-only · Без параметров.

`{}`

## list_restore_points

Newest full-state boundaries: restorePoints with serverSeq, timestamp (ms) and type. Metadata only; does not restore data.

read-only · `limit`: `integer minimum=1, maximum=100, default=30`

`{"limit":10}`

## create_menu_folder

Append a folder at root or under folderId. Supply a fresh UUID v4 as id. Returns projectTree or tagTree.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `menuType`*: `"PROJECT" | "TAG"`; `id`*: `uuid`; `name`*: `string minLength=1, maxLength=200`; `folderId`*: `string minLength=1, maxLength=255 | null`

`{"expectedSeq":1,"menuType":"TAG","id":"99393e44-5be5-4ebe-9854-066b4e4967fa","name":"Review","folderId":null}`

## move_menu_item

Append a project or tag to folderId, or null for root. Returns projectTree or tagTree.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `menuType`*: `"PROJECT" | "TAG"`; `folderId`*: `string minLength=1, maxLength=255 | null`

`{"expectedSeq":2,"menuType":"TAG","id":"g","folderId":"99393e44-5be5-4ebe-9854-066b4e4967fa"}`

## rename_menu_folder

Rename one project or tag folder, preserving its children and position.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `menuType`*: `"PROJECT" | "TAG"`; `name`*: `string minLength=1, maxLength=200`

`{"expectedSeq":3,"menuType":"TAG","id":"99393e44-5be5-4ebe-9854-066b4e4967fa","name":"Weekly"}`

## delete_menu_folder

Delete an empty menu folder after exact name confirmation. Requires SP_EXCLUSIVE_WRITER except for dryRun.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `dryRun`: `boolean`; `confirmationId`: `uuid`; `menuType`*: `"PROJECT" | "TAG"`; `name`*: `string minLength=1, maxLength=200`

`{"expectedSeq":5,"menuType":"TAG","id":"99393e44-5be5-4ebe-9854-066b4e4967fa","name":"Weekly"}`

## add_link_attachment

Attach a public HTTPS bookmark without credentials, query or fragment. Returns the task ID; list links for attachment IDs.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `url`*: `string maxLength=2048`; `title`: `string minLength=1, maxLength=200`

`{"expectedSeq":1,"id":"t","url":"https://example.test/guide","title":"Guide"}`

## update_link_attachment

Change a public bookmark URL or title by task and attachment ID.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `attachmentId`*: `string minLength=1, maxLength=255`; `url`: `string maxLength=2048`; `title`: `string minLength=1, maxLength=200`

`{"expectedSeq":2,"id":"t","attachmentId":"link","title":"Edited"}`

## remove_link_attachment

Remove a bookmark from a task after exact attachment ID and URL confirmation.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `attachmentId`*: `string minLength=1, maxLength=255`; `url`*: `string maxLength=2048`

`{"expectedSeq":3,"id":"t","attachmentId":"link","url":"https://example.test/guide"}`

## update_task_settings

Change synchronized task defaults for future actions on all devices. Returns the tasks section ID.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `defaultProjectId`: `string minLength=1, maxLength=255 | false | null`; `isMarkdownFormattingInNotesEnabled`: `boolean`; `isAutoAddWorkedOnToToday`: `boolean`; `isAutoMarkParentAsDone`: `boolean`; `priorityIconPreset`: `"chevrons" | "numbers"`

`{"expectedSeq":1,"priorityIconPreset":"numbers"}`

## create_metric

Create a missing daily metric with notes, reflection or ratings. The ID is the calendar date.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `date`*: `date`; `notes`: `string minLength=1, maxLength=8192`; `reflection`: `string minLength=1, maxLength=8192`; `impactOfWork`: `integer minimum=1, maximum=4`; `energyCheckin`: `integer minimum=1, maximum=3`

`{"expectedSeq":1,"date":"2026-03-01","notes":"Review"}`

## update_metric

Edit notes, ratings or a single reflection on an existing day. Preserve focus sessions.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `date`; `notes`: `string minLength=1, maxLength=8192`; `reflection`: `string minLength=1, maxLength=8192`; `impactOfWork`: `integer minimum=1, maximum=4`; `energyCheckin`: `integer minimum=1, maximum=3`

`{"expectedSeq":2,"id":"2026-03-01","energyCheckin":2}`

## log_focus_session

Append a completed focus session (milliseconds) to an existing day without changing task time.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `date`; `duration`*: `integer minimum=1000, maximum=86400000`

`{"expectedSeq":3,"id":"2026-03-01","duration":1500000}`

## delete_metric

Delete a day including its focus history. Supply the entire metric returned by get_metric.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `date`; `expected`*: `{id: date; focusSessions?: array<integer minimum=0, maximum=9007199254740991> maxItems=1000; notes?: string maxLength=8192 | null; remindTomorrow?: boolean; reflections?: array<{text: string maxLength=8192; created: integer minimum=0, maximum=8640000000000000}> maxItems=100; impactOfWork?: integer minimum=0, maximum=4 | null; energyCheckin?: integer minimum=1, maximum=3 | null; totalWorkMinutes?: number minimum=0 | null; completedTasks?: integer minimum=0, maximum=9007199254740991 | null; plannedTasks?: integer minimum=0, maximum=9007199254740991 | null}`

`{"expectedSeq":4,"id":"2026-03-01","expected":{"id":"2026-03-01","notes":"Review","energyCheckin":2,"reflections":[],"remindTomorrow":false,"focusSessions":[1500000]}}`

## create_board

Create a two-column To Do / Done board.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `title`*: `string minLength=1, maxLength=500`

`{"expectedSeq":1,"title":"Review"}`

## rename_board

Rename an uncustomized MCP board.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `title`*: `string minLength=1, maxLength=500`

`{"expectedSeq":2,"id":"mcp-board-b","title":"Review today"}`

## rename_board_panel

Rename one column of an MCP board, retaining its filters and manual order.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `title`*: `string minLength=1, maxLength=500`; `panelId`*: `string minLength=1, maxLength=255`

`{"expectedSeq":3,"id":"mcp-board-b","panelId":"mcp-board-b-TO_DO","title":"Ready"}`

## reorder_boards

Set the complete board order. Returns the first board ID.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `ids`*: `array<string minLength=1, maxLength=255> minItems=2, maxItems=1000`

`{"expectedSeq":4,"ids":["mcp-board-b","mcp-board-a"]}`

## delete_board

Delete an uncustomized MCP board after exact title confirmation.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `title`*: `string minLength=1, maxLength=500`

`{"expectedSeq":3,"id":"mcp-board-b","title":"Review today"}`

## create_section

Append an empty section to an active project.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `projectId`*: `string minLength=1, maxLength=255`; `title`*: `string minLength=1, maxLength=200`

`{"expectedSeq":1,"projectId":"INBOX_PROJECT","title":"Focus"}`

## update_section

Rename or expand/collapse a project section.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `title`: `string minLength=1, maxLength=200`; `isExpanded`: `boolean`

`{"expectedSeq":2,"id":"s","title":"Today","isExpanded":true}`

## delete_section

Delete an empty project section after exact title confirmation.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `title`*: `string minLength=1, maxLength=200`

`{"expectedSeq":6,"id":"s","title":"Today"}`

## reorder_sections

Order all sections of one project. Supply the first section as id.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `ids`*: `array<string minLength=1, maxLength=255> minItems=2, maxItems=100`

`{"expectedSeq":3,"id":"s","ids":["s","s2"]}`

## add_task_to_section

Place an open main task after a peer or null for first. For transfers supply source id and targetSectionId.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `taskId`*: `string minLength=1, maxLength=255`; `afterTaskId`*: `string minLength=1, maxLength=255 | null`; `targetSectionId`: `string minLength=1, maxLength=255`

`{"expectedSeq":4,"id":"s","taskId":"t","afterTaskId":null}`

## remove_task_from_section

Move an open task out of its section after an unsectioned peer or null for first.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `taskId`*: `string minLength=1, maxLength=255`; `afterTaskId`*: `string minLength=1, maxLength=255 | null`

`{"expectedSeq":5,"id":"s","taskId":"t","afterTaskId":null}`

## create_subtask

Append a child to an open main task with no unallocated time.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `parentId`*: `string minLength=1, maxLength=255`; `title`*: `string minLength=1, maxLength=500`

`{"expectedSeq":1,"parentId":"p","title":"Child"}`

## move_subtask

Reorder or reparent a child after a sibling, or null for first. Recalculates both parents.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `parentId`*: `string minLength=1, maxLength=255`; `afterTaskId`*: `string minLength=1, maxLength=255 | null`

`{"expectedSeq":2,"id":"child","parentId":"p","afterTaskId":null}`

## convert_to_subtask

Nest a standalone task under another in the same project.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `parentId`*: `string minLength=1, maxLength=255`

`{"expectedSeq":1,"parentId":"p","id":"t"}`

## convert_to_main_task

Promote a child to the project task list.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":1,"id":"t"}`

## pin_note

Pin a project note to Today.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":1,"id":"n"}`

## unpin_note

Unpin a project note from Today.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":2,"id":"n"}`

## reorder_projects

Order selected active project siblings in a menu folder; missing slots may be added at root.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `ids`*: `array<string minLength=1, maxLength=255> minItems=2, maxItems=100`

`{"expectedSeq":1,"ids":["p2","p1"]}`

## reorder_backlog

Move a backlog task after another task in that backlog, or null for first.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `afterTaskId`*: `string minLength=1, maxLength=255 | null`

`{"expectedSeq":1,"id":"b","afterTaskId":null}`

## move_all_from_backlog

Append the full backlog to the main list. Supply the project id and every backlog task ID in current order.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `ids`*: `array<string minLength=1, maxLength=255> minItems=1, maxItems=1000`

`{"expectedSeq":1,"id":"p","ids":["b","c"]}`

## reorder_today

Move an open untimed main task after another task due today, or null for first. Returns TODAY.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `afterTaskId`*: `string minLength=1, maxLength=255 | null`

`{"expectedSeq":1,"id":"t","afterTaskId":null}`

## reorder_tags

Order selected sibling tags within their existing menu slots.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `ids`*: `array<string minLength=1, maxLength=255> minItems=2, maxItems=100`

`{"expectedSeq":1,"ids":["g2","g1"]}`

## reorder_tasks

Move an open main task after an open project peer or null for first. Returns the project ID.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `afterTaskId`*: `string minLength=1, maxLength=255 | null`

`{"expectedSeq":1,"id":"t","afterTaskId":"other"}`

## reorder_notes

Supply the complete note order for a project or null for Today.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `projectId`*: `string minLength=1, maxLength=255 | null`; `ids`*: `array<string minLength=1, maxLength=255> minItems=1, maxItems=200`

`{"expectedSeq":1,"projectId":"p","ids":["b","a"]}`

## set_reminder

Set a reminder in Unix ms for a timed task.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `remindAt`*: `integer exclusiveMinimum=0, maximum=9007199254740991`

`{"expectedSeq":1,"id":"t","remindAt":4070908700000}`

## remove_reminder

Dismiss a reminder without unscheduling.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":2,"id":"t"}`

## remove_time_spent

Subtract milliseconds from a daily leaf balance.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `date`*: `date`; `duration`*: `integer exclusiveMinimum=0, maximum=86400000`

`{"expectedSeq":1,"id":"t","date":"2026-03-01","duration":1000}`

## update_worklog

Set daily leaf balance in milliseconds, not a session.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `date`*: `date`; `duration`*: `integer minimum=0, maximum=86400000`

`{"expectedSeq":1,"id":"t","date":"2026-03-01","duration":300000}`

## round_time_spent

Round daily task time to an SP interval.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `date`*: `date`; `roundTo`*: `"5M" | "QUARTER" | "HALF" | "HOUR"`; `isRoundUp`: `boolean default=false`

`{"expectedSeq":1,"id":"t","date":"2026-03-01","roundTo":"5M"}`

## create_project

Create a project only when explicitly requested, optionally enabling backlog. A board requires create_board. If unavailable, report the limitation without creating a project.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `title`*: `string minLength=1, maxLength=500`; `isEnableBacklog`: `boolean default=false`

`{"expectedSeq":1,"title":"New"}`

## move_to_backlog

Move an active top-level task into its enabled project backlog.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":1,"id":"t"}`

## remove_from_backlog

Return a backlog task to its project list.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":2,"id":"t"}`

## plan_for_day

Plan an untimed open task for a future logical day.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `date`*: `date`; `addToTop`: `boolean default=false`

`{"expectedSeq":1,"id":"t","date":"2099-02-01"}`

## transfer_planner_task

Move an open, untimed top-level leaf between two future Planner days. targetIndex is zero-based in the stored destination list.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `prevDay`*: `date`; `newDay`*: `date`; `targetIndex`*: `integer minimum=0, maximum=9007199254740991`

`{"expectedSeq":3,"id":"t","prevDay":"2099-02-02","newDay":"2099-02-01","targetIndex":1}`

## reorder_planner

Move a task within a future day using zero-based planner indexes.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `date`*: `date`; `fromIndex`*: `integer minimum=0, maximum=9007199254740991`; `toIndex`*: `integer minimum=0, maximum=9007199254740991`

`{"expectedSeq":2,"date":"2099-02-01","fromIndex":0,"toIndex":1}`

## update_project

Rename a project other than Inbox, preserving tasks and notes.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `title`*: `string minLength=1, maxLength=500`

`{"expectedSeq":2,"id":"p","title":"Edited"}`

## set_project_hidden

Hide or show an active project in the menu without archiving it.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `hidden`*: `boolean`

`{"expectedSeq":2,"id":"p","hidden":true}`

## archive_project

Archive an isolated empty project.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":3,"id":"p"}`

## unarchive_project

Restore an isolated archived project.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":4,"id":"p"}`

## complete_project

Complete and archive an isolated project.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":5,"id":"p"}`

## reopen_project

Reopen an isolated completed project.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":6,"id":"p"}`

## delete_project

Delete an empty default project. Confirm title and, if present, every active session date. Requires SP_EXCLUSIVE_WRITER except for dryRun.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `dryRun`: `boolean`; `confirmationId`: `uuid`; `title`*: `string minLength=1, maxLength=500`; `sessionDates`: `array<date> minItems=1, maxItems=100`

`{"expectedSeq":7,"id":"p","title":"Edited"}`

## move_task

Transfer a main task and its children to another project. Never use for backlog, even with dryRun. The minimal profile cannot manage backlog: report this limitation. Other profiles require move_to_backlog.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `dryRun`: `boolean`; `targetProjectId`*: `string minLength=1, maxLength=255`

`{"expectedSeq":8,"id":"t","targetProjectId":"p"}`

## move_note

Move a note to an active project, preserving its Today pin.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `targetProjectId`*: `string minLength=1, maxLength=255`

`{"expectedSeq":9,"id":"n","targetProjectId":"p"}`

## create_habit

Create a click counter (default), stopwatch or repeating countdown. Stopwatch goals and countdownDuration are in ms. Weekdays use 0 for Sunday.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `title`*: `string minLength=1, maxLength=500`; `type`: `"ClickCounter" | "StopWatch" | "RepeatedCountdownReminder"`; `isEnabled`: `boolean`; `isTrackStreaks`: `boolean`; `streakMinValue`: `integer exclusiveMinimum=0, maximum=9007199254740991`; `streakMode`: `"specific-days" | "weekly-frequency"`; `streakWeekDays`: `object`; `streakWeeklyFrequency`: `integer minimum=1, maximum=7`; `streakDirection`: `"build" | "avoid"`; `countdownDuration`: `integer exclusiveMinimum=0, maximum=9007199254740991`

`{"expectedSeq":1,"title":"Count"}`

## update_habit

Edit name, enablement, countdown or streak goal. Disabling streaks clears the goal, preserving history. Avoid requires a recorded day.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `title`: `string minLength=1, maxLength=500`; `isEnabled`: `boolean`; `isTrackStreaks`: `boolean`; `streakMinValue`: `integer exclusiveMinimum=0, maximum=9007199254740991`; `streakMode`: `"specific-days" | "weekly-frequency"`; `streakWeekDays`: `object`; `streakWeeklyFrequency`: `integer minimum=1, maximum=7`; `streakDirection`: `"build" | "avoid"`; `countdownDuration`: `integer exclusiveMinimum=0, maximum=9007199254740991`

`{"expectedSeq":2,"id":"h","title":"Edited"}`

## add_habit_time

Add elapsed milliseconds to a stopwatch for a date. Does not switch a device timer on or off.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `date`*: `date`; `duration`*: `integer exclusiveMinimum=0, maximum=86400000`

`{"expectedSeq":2,"id":"watch","date":"2026-03-01","duration":60000}`

## delete_habit

Delete a counter and its history after title confirmation.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `title`*: `string minLength=1, maxLength=500`

`{"expectedSeq":6,"id":"h","title":"Edited"}`

## increment_habit

Add one click or completed countdown for a date.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `date`*: `date`

`{"expectedSeq":3,"id":"h","date":"2026-03-01"}`

## decrement_habit

Subtract one click or countdown for a date, clamped to zero.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `date`*: `date`

`{"expectedSeq":4,"id":"h","date":"2026-03-01"}`

## set_habit_value

Replace the daily count or absolute stopwatch time in milliseconds.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `date`*: `date`; `value`*: `integer minimum=0, maximum=9007199254740991`

`{"expectedSeq":5,"id":"h","date":"2026-03-01","value":2}`

## set_deadline

Set either a day or Unix-ms deadline. Optional deadlineRemindAt for timed deadlines.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `deadlineDay`: `date`; `deadlineWithTime`: `integer exclusiveMinimum=0, maximum=8640000000000000`; `deadlineRemindAt`: `integer exclusiveMinimum=0, maximum=8640000000000000`

`{"expectedSeq":10,"id":"t","deadlineDay":"2099-01-01"}`

## remove_deadline

Remove an existing task deadline.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":11,"id":"t"}`

## clear_deadline_reminder

Dismiss the deadline reminder without moving or clearing the deadline.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":1,"id":"t"}`

## reschedule_task

Move a timed task to a future Unix timestamp in ms, without a reminder.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `dueWithTime`*: `integer exclusiveMinimum=0, maximum=8640000000000000`

`{"expectedSeq":12,"id":"t","dueWithTime":4070995200000}`

## plan_for_today

Plan one open standalone task for the current logical day.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"id":"t","expectedSeq":8}`

## remove_from_today

Unschedule an untimed task planned for today.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"id":"t","expectedSeq":14}`

## create_recurrence

Link a planned leaf to a paused rule. repeatFromCompletionDate waits for SP completion; weeks become 7 × days (max 365 days). Pair time (HH:mm) with reminder. Templates apply to future copies.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `repeatEvery`*: `integer minimum=1, maximum=365`; `repeatCycle`: `"DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY" default=DAILY`; `repeatFromCompletionDate`: `boolean`; `waitForCompletion`: `boolean`; `startTime`: `string`; `remindAt`: `"DoNotRemind" | "AtStart" | "m5" | "m10" | "m15" | "m30" | "h1"`; `repeatUntilDay`: `date`; `deadlineOffsetDays`: `integer minimum=0, maximum=3650`; `subTaskTemplates`: `array<{title: string minLength=1, maxLength=500; timeEstimate?: integer minimum=0, maximum=86400000; notes?: string maxLength=8192}> minItems=1, maxItems=16`

`{"id":"t","repeatEvery":2,"expectedSeq":9}`

## update_recurrence

Set the title or interval of a paused calendar rule without rewriting existing tasks.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `repeatEvery`: `integer minimum=1, maximum=365`; `title`: `string minLength=1, maxLength=500`

`{"id":"r","repeatEvery":3,"expectedSeq":10}`

## skip_occurrence

Skip a future uncreated occurrence of a fixed calendar rule.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `date`*: `date`

`{"expectedSeq":1,"id":"r","date":"2099-01-01"}`

## resume_recurrence

Resume a calendar rule without backfilling missed days.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"id":"r","expectedSeq":11}`

## pause_recurrence

Pause an active rule without a dated pause.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"id":"r","expectedSeq":12}`

## delete_recurrence

Delete a paused rule and unlink active and archived instances. Requires SP_EXCLUSIVE_WRITER except for dryRun.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `dryRun`: `boolean`; `confirmationId`: `uuid`; `title`*: `string minLength=1, maxLength=500`

`{"id":"r","title":"Synthetic","expectedSeq":13}`

## create_tag

Create a regular tag with SP default settings.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `title`*: `string minLength=1, maxLength=500`

`{"title":"Tag","expectedSeq":1}`

## update_tag

Rename a regular tag.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `title`*: `string minLength=1, maxLength=500`

`{"id":"g","title":"Edited","expectedSeq":2}`

## delete_tag

Delete an unreferenced regular tag after exact title confirmation. Requires SP_EXCLUSIVE_WRITER except for dryRun.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `dryRun`: `boolean`; `confirmationId`: `uuid`; `title`*: `string minLength=1, maxLength=500`

`{"id":"g","title":"Edited","expectedSeq":5}`

## add_tag_to_task

Assign a regular tag to a task or subtask.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `tagId`*: `string minLength=1, maxLength=255`

`{"id":"t","tagId":"g","expectedSeq":3}`

## remove_tag_from_task

Unassign a regular tag from a task or subtask.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `tagId`*: `string minLength=1, maxLength=255`

`{"id":"t","tagId":"g","expectedSeq":4}`

## archive_task

Archive a completed tree and historical sessions across all contexts. First dryRun, show the plan and stop. Wait for a new user message explicitly approving that plan before execution. Confirm the exact sessionDays. Requires SP_EXCLUSIVE_WRITER except for dryRun.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `dryRun`: `boolean`; `confirmationId`: `uuid`; `sessionDays`: `array<{contextType: "PROJECT" | "TAG"; id: string minLength=1, maxLength=255; date: date}> maxItems=500`

`{"id":"t","expectedSeq":6}`

## restore_task

Restore a tree at the end of its project, reopening only its root. Preview affected IDs with dryRun.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `dryRun`: `boolean`

`{"id":"t","expectedSeq":7}`

## delete_task

Delete an unscheduled main task and its time. Confirm every child ID and title in order. Requires SP_EXCLUSIVE_WRITER except for dryRun.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `dryRun`: `boolean`; `confirmationId`: `uuid`; `title`*: `string minLength=1, maxLength=500`; `children`: `array<{id: string minLength=1, maxLength=255; title: string minLength=1, maxLength=500}> minItems=1, maxItems=100`

`{"expectedSeq":8,"id":"t","title":"Edited"}`

## create_task

Create a project task at the top of its active list.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `projectId`*: `string minLength=1, maxLength=255`; `title`*: `string minLength=1, maxLength=500`; `notes`: `string maxLength=8192`; `timeEstimate`: `integer minimum=0, maximum=9007199254740991`

`{"expectedSeq":1,"projectId":"INBOX_PROJECT","title":"Synthetic"}`

## update_task

Change title, notes, priority (1–3, null clears) or a leaf task estimate in ms.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `title`: `string minLength=1, maxLength=500`; `priority`: `1 | 2 | 3 | null`; `notes`: `string maxLength=8192`; `timeEstimate`: `integer minimum=0, maximum=9007199254740991`

`{"expectedSeq":2,"id":"t","title":"Edited"}`

## complete_task

Complete an open task. Waiting repeat leaves may need a second, non-atomic rule update. Retry with fresh seq after reconciliation.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":3,"id":"t"}`

## reopen_task

Reopen a completed task without changing its children.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":4,"id":"t"}`

## schedule_task

Schedule an open unscheduled leaf task at a future Unix timestamp in ms.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `dueWithTime`*: `integer exclusiveMinimum=0, maximum=8640000000000000`

`{"expectedSeq":5,"id":"t","dueWithTime":4070908800000}`

## unschedule_task

Remove a task schedule and its reminder without changing child schedules.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"expectedSeq":6,"id":"t"}`

## update_work_session

Correct an active project/tag day. Unix ms, break count and break ms. Returns the composite context key.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `date`*: `date`; `contextType`*: `"PROJECT" | "TAG"`; `startAt`: `integer exclusiveMinimum=0, maximum=8640000000000000`; `endAt`: `integer exclusiveMinimum=0, maximum=8640000000000000`; `breakCount`: `integer minimum=0, maximum=9007199254740991`; `breakMs`: `integer minimum=0, maximum=86400000`

`{"id":"INBOX_PROJECT","contextType":"PROJECT","date":"2026-03-01","expectedSeq":1,"breakMs":60000,"breakCount":1}`

## add_time_spent

Add up to one day of work in ms to a leaf task.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `date`*: `date`; `duration`*: `integer exclusiveMinimum=0, maximum=86400000`

`{"expectedSeq":7,"id":"t","date":"2026-03-01","duration":60000}`

## set_subtask_visibility

Show all subtasks, hide completed subtasks, or collapse the whole list.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `mode`*: `"show" | "hide-done" | "hide-all"`

`{"expectedSeq":3,"id":"parent","mode":"hide-all"}`

## create_note

Create a project note, or pass projectId:null to create a note pinned only to Today.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `projectId`*: `string minLength=1, maxLength=255 | null`; `content`*: `string minLength=1, maxLength=8192`

`{"projectId":"INBOX_PROJECT","content":"Synthetic","expectedSeq":1}`

## update_note

Change content or lock state. Unlock a locked note separately before editing.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`; `content`: `string minLength=1, maxLength=8192`; `isLock`: `boolean`

`{"id":"n","content":"Edited","expectedSeq":2}`

## delete_note

Permanently delete an unlocked, unpinned project note or a Today-only note.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `id`*: `string minLength=1, maxLength=255`

`{"id":"n","expectedSeq":3}`

## generate_occurrence

Generate the next date. After-completion rules require SP completion and its updated rule, with no open predecessor. Resumable, non-atomic.

read-write · `id`*: `string minLength=1, maxLength=255`; `date`*: `date`; `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `dryRun`: `boolean default=false`

`{"expectedSeq":1,"id":"r","date":"2099-01-01","dryRun":true}`

## start_timer

Start a local persisted leaf timer on this device.

read-write · `id`*: `string minLength=1, maxLength=255`; `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`

`{"id":"t","expectedSeq":1}`

## get_active_timer

Read this device timer, not the SP UI timer.

read-write · Без параметров.

`{}`

## stop_timer

Post up to 24h elapsed to the start date. Optional explicit end in Unix ms requires destructive permission.

read-write · `sessionId`*: `uuid`; `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `endedAt`: `integer exclusiveMinimum=0, maximum=9007199254740991`

`{"sessionId":"99393e44-5be5-4ebe-9854-066b4e4967fa","expectedSeq":1}`

## cancel_timer

Discard a local timer without logging time.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `sessionId`*: `uuid`; `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`

`{"sessionId":"99393e44-5be5-4ebe-9854-066b4e4967fa","expectedSeq":1}`

## batch_create_tasks

Create up to 20 project tasks in order. Non-atomic.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `items`*: `array<{projectId: string minLength=1, maxLength=255; title: string minLength=1, maxLength=500}> minItems=1, maxItems=20`; `dryRun`: `boolean default=false`

`{"expectedSeq":1,"items":[{"projectId":"INBOX_PROJECT","title":"Task"}]}`

## batch_update_tasks

Rename up to 20 distinct leaf tasks. Non-atomic.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `items`*: `array<{id: string minLength=1, maxLength=255; title: string minLength=1, maxLength=500}> minItems=1, maxItems=20`; `dryRun`: `boolean default=false`

`{"expectedSeq":2,"items":[{"id":"t","title":"Edited"}]}`

## batch_complete_tasks

Complete up to 20 distinct open leaf tasks. Non-atomic.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `items`*: `array<{id: string minLength=1, maxLength=255}> minItems=1, maxItems=20`; `dryRun`: `boolean default=false`

`{"expectedSeq":3,"items":[{"id":"t"}]}`

## batch_delete_tasks

Delete up to 20 isolated tasks with exact titles. Non-atomic. Requires SP_EXCLUSIVE_WRITER except for dryRun.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `items`*: `array<{id: string minLength=1, maxLength=255; title: string minLength=1, maxLength=500}> minItems=1, maxItems=20`; `confirmationId`: `uuid`; `dryRun`: `boolean default=false`

`{"expectedSeq":4,"items":[{"id":"t","title":"Edited"}],"dryRun":true}`

## duplicate_task

Copy a standalone task into the same project, without time logs, links or attachments.

read-write · `id`*: `string minLength=1, maxLength=255`; `title`: `string minLength=1, maxLength=500`; `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`

`{"id":"t","title":"Copy","expectedSeq":1}`

## prepare_task

Queue a new task locally for later sync_push; no remote write.

read-write · `projectId`*: `string minLength=1, maxLength=255`; `title`*: `string minLength=1, maxLength=500`; `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`

`{"expectedSeq":1,"projectId":"INBOX_PROJECT","title":"Queued"}`

## rebase_prepared_task

Revalidate an unsent create against a newer cursor. Keeps its IDs and does not upload.

read-write · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `operationId`*: `uuid`

`{"expectedSeq":2,"operationId":"99393e44-5be5-4ebe-9854-066b4e4967fa"}`

## cancel_prepared_task

Discard only the never-sent local task creation identified by operationId. No remote change.

read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true · `expectedSeq`*: `integer exclusiveMinimum=0, maximum=9007199254740991`; `operationId`*: `uuid`

`{"expectedSeq":2,"operationId":"99393e44-5be5-4ebe-9854-066b4e4967fa"}`

## get_pending_operations

Local unconfirmed head of this device, without content.

read-write · Без параметров.

`{}`

## get_sync_conflicts

Report unresolved local queue conflicts against the current cursor.

read-write · Без параметров.

`{}`

## sync_push

Reconcile or resend the exact encrypted pending operation by ID.

read-write · `operationId`*: `uuid`

`{"operationId":"99393e44-5be5-4ebe-9854-066b4e4967fa"}`

## sync_now

Pull and validate. To retry a pending operation, provide its ID.

read-write · `operationId`: `uuid`

`{}`
