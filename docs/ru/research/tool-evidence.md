# Где проверяют инструменты MCP · исходная карта 162 и дополнения до 164

[English](../../en/research/tool-evidence.md) · [Документация](../README.md)

После статического среза ниже в [Compose](../../../test/lab.test.ts) добавлена сверка
всех 52 чтений через оба транспорта и промежуточных эффектов записи (9/9).
`get_server_status` и `list_restore_points` проверены в [unit](../../../test/devices.test.ts),
stdio, Compose, [Web](../../../test/roundtrip.mjs) и облаке. Пробелы unit закрыты
в [командах](../../../test/command-contracts.test.ts) и [recovery](../../../test/recovery.test.ts).
Результаты запусков — [журнал](../implementation-progress.md), [матрица](../tool-matrix.md).
Исходная таблица ниже сохраняет исторические обозначения профилей генератора.

Статическая карта для `0.1.0-alpha.3`. В строке учитывается **путь до вызова, от которого сценарий требует успеха**. Это не журнал прогонов: неизвестно, дошёл ли конкретный запуск до строки и совпал ли результат. Сборка, тесты, клиенты и внешние среды для этой карты не запускались.

|Профиль|Разных имён на положительном пути|Что ограничивает вывод|
|---|---:|---|
|Compose, stdio / SDK InMemory|162 / 162|Включая вызовы с проверкой только ответа. SDK — при полном запуске без `SP_LAB_ENTRY`.|
|Локальный SP Web: основной / `--extended`|62 / 72|Вместе 112, с дополнительными профилями 143. Вызов в процессе Web-теста не означает сверку его ответа с SP.|
|Live `--queries`|50 попыток, 4 допустимых отказа|На пути без прочих ошибок от 46 до 50 ответов без ошибки.|
|Live `--web` как первый флаг|3|Чтение маркера, проверка состояния и курсор для сравнения с SP.|
|Live, объединение циклов записи с их контрольными чтениями|до 142|Из них 111 дополнительных инструментов, `reorder_boards` зависит от исходных досок. У доменных циклов с необязательным `--web` — до 141 имени, включая 110 дополнительных.|
|OpenCode / Hermes|8 / 8|У каждого 4 в read-only и те же 4 плюс ещё 4 в read-write. Схемы проверяются у всех 162.|

Основание счёта: [регистрация и диспетчер](../../../src/server.ts#L11), [49 запросов](../../../src/queries.ts#L183) + `list_devices`, [95 команд](../../../src/commands.ts#L137) + [17 составных и локальных операций](../../../src/flows.ts#L43). Наборы ключей совпадают с [examples / writeExamples / extendedExamples](../../../test/examples.ts) — 50 + 11 + 101. Последние 112 доступны только в read-write, включая три чтения локального состояния. Для полного реестра требуется разрешение разрушительных операций; для отправки `delete_task`, `batch_delete_tasks`, `delete_project`, `delete_tag` и `archive_task` есть ещё проверка `SP_EXCLUSIVE_WRITER` [в клиенте](../../../src/client.ts#L628).

## Как читать таблицы

- **stdio / SDK** — только [Compose](../../../test/lab.test.ts#L24), соответственно дочерний MCP через [StdioClientTransport](../../../scripts/mcp.mjs) и MCP через `InMemoryTransport`. **К** — вызов с контролем ответа (например, `isError`, `seq`, форма, ID, квитанция); **Р** — хотя бы в одном цикле проверяют и значение поля, состав, порядок или эффект через чтение; **Ц** — проверяют общий итог цепочки или счётчики, эффект шага отдельно не выделен. Берётся наиболее содержательная проверка в профиле. Успех `dryRun` не считается выполненной записью.
- **Web** — локальные профили с положительным MCP-вызовом. **Q** — только live `--queries` с учётом обязательной проверки маркера; `?` — ошибку можно засчитать в `NEGATIVE_ONLY`. **live** — остальные основные облачные сценарии. `?` после кода профиля — вызов по условию. **OC / HA** — OpenCode / Hermes: `С` — только каталог и проверка схемы, `Р` — также вызов со сверкой, `Р−` — дополнительно серверный отказ. `—` — соответствующего пути не найдено.
- **unit** — положительная и отрицательная ветви без Compose и внешних клиентов. `файл:число` означает `test/файл.test.ts`, строку вызова или начало проверяемого блока. Без префикса — вызов запроса, `commands[name].prepare` с проверкой действия/состояния либо `execute`/`runFlow`; `д` — только доменная функция в указанном свидетельстве. `recovery` — [локальный HTTP-стенд](../../../test/recovery.test.ts#L17), не реальный SuperSync. Проверка только входящего action, подмена ответа тестом или упоминание имени в очереди не зачтены за вызов команды. Общие отказы по правам и схемам приведены отдельно.

### Что именно вызывается

1. **Compose** (`RUN_SP_LAB=1`): [stdio](../../../test/lab.test.ts#L206) перебирает все 50 примеров чтения (`seq:1`, `isError:false`), затем N и T. [SDK](../../../test/lab.test.ts#L276) сверяет размер каталога, вызывает 11 `writeExamples` с проверкой ID, `confirmed`, `seq` и числа POST при потере первого ответа. [Семь групп](../../../test/lab.test.ts#L666) вызывают `domains` сначала через stdio, затем на другой базе через SDK, где `menus` дополнительно перебирает все 50 запросов. `afterAll` сравнивает наборы вызовов со 101 ключом `extendedExamples` только при `completed === groups.length`. [Счётчик](../../../test/domains.mjs#L65) исключает ошибки, `dryRun` и `sync_now` без ID; добавление имени предшествует проверке полей. Положительные пути в карте определены по телам групп и вызываемых модулей. Переданный из Compose `verify` пуст. Второй автор в `flow` даже при SDK открывает отдельный stdio. Прямые `execute`, `runFlow` и `connect` в гонках не прибавляют имён MCP.
2. **Пакет и обычный тест stdio**: [test:pack](../../../scripts/package.mjs#L37-L59) на момент
   проверки без `RUN_SP_LAB=1` проверял только каталог чтения и аннотации. При `SP_LAB_ENTRY`
   пропускается повтор семи групп через SDK, а не все внутрипроцессные тесты. На
   [синтетическом HTTP-сервере](../../../test/stdio.test.ts#L51) stdio действительно вызывает все
   50 запросов, проверяя `seq`, отсутствие утечки и GET; это не Compose.
3. **OpenCode** (`sp_`, [локальный ответ модели](../../../test/clients.test.ts#L101)) и **Hermes** (`mcp_sp_`, [Python registry.dispatch](../../../test/clients.test.ts#L334)) включаются отдельно через `RUN_SP_CLIENTS=1`. [Проверка каталога](../../../test/clients.test.ts#L20) сопоставляет точные имена и AJV-схемы с примерами, лишними и пропущенными полями. [Вызовы обоих клиентов](../../../test/clients.test.ts#L371): `get_task`, `get_planner`, `sync_status`, `list_notes`; в read-write также `create_note`, `get_note`, `update_note`, `delete_note`. Проверяют чтение после перезапуска, конфликт устаревшей правки, неизменность содержимого после отказа и возврат списка. Отказы: `get_planner` → `INVALID_PARAMS`, `update_note` → `CONFLICT`, `get_note` → `NOT_FOUND`.

**Отрицательные вызовы сверх unit.** [Права](../../../test/permissions.test.ts#L7): все 112 дополнительных имён вызываются в read-only с ожиданием `UNKNOWN_TOOL`, 22 из `protectedTools` — ещё и без destructive в read-write с ожиданием `FORBIDDEN`, до сети. В полном режиме этот тест проверяет аннотации, не успех записи. В Compose stdio есть `INVALID_PARAMS` на лишний ключ у всех 162: [50 запросов](../../../test/lab.test.ts#L209), [8 задач](../../../test/note-cycle.mjs#L12), [3 заметки](../../../test/note-cycle.mjs#L62), [101 дополнительное имя](../../../test/domains.mjs#L149). Для заметок отдельные [отказы по праву, версии и ID](../../../test/lab.test.ts#L226). Также есть `sync_push` при конфликте, запреты на `delete_task`, `batch_delete_tasks` (preview) и `create_subtask` при таймере, запрет `archive_task` без права, [частичный `batch_create_tasks`](../../../test/lab.test.ts#L594) и [каскадный конфликт трёх вызовов](../../../test/races.ts#L196). Эти пути не заменяют проверки успешного результата.

### Указатель циклов

Коды в столбце **live** обозначают первые флаги `scripts/live.mjs`. В **Web** те же коды обозначают одноимённые одиночные профили `scripts/browser.mjs`, а `0` и `ext` — составные. Столбец Compose позволяет найти группу, в которой вызывается имя, по коду цикла. Общие чтения и вложенные циклы указаны ниже.

|Код|Цикл и точка входа|Compose|Локальный Web|
|---|---|---|---|
|N, T|[`--write` (заметки), `--write-tasks`](../../../test/note-cycle.mjs#L5)|stdio: оба цикла; SDK: цикл `writeExamples`|0|
|dom|[`--domains`](../../../test/domains.mjs#L382)|core|0|
|col|[`--collections`](../../../test/domains.mjs#L437)|core|0|
|hab|[`--habits`](../../../test/domains.mjs#L475) и [секундомер/обратный отсчёт](../../../test/habits.mjs#L13)|core: счётчик; extras: два других типа|0, hab; в x только два других типа|
|edit|[`--editing`](../../../test/domains.mjs#L489)|extended|ext|
|flow|[`--flows`](../../../test/domains.mjs#L554)|extended|ext|
|timer|[`--timer`](../../../test/domains.mjs#L743)|extended|ext|
|plan|[`--planner`](../../../test/domains.mjs#L663) и [перенос дня](../../../test/planner-transfer.mjs#L3)|extended: основной; extras: перенос|ext, plan; в x только перенос|
|menu|[`--menus`](../../../test/domains.mjs#L731), динамические `create_`, `reorder_`, `delete_` для `tag` и `project`|menus|ext|
|fold|[`--folders`](../../../test/domains.mjs#L703)|menus|ext, fold|
|back|[`--backlog`](../../../test/backlog.mjs#L4)|menus|ext, back|
|ws|[`--workspace`](../../../test/domains.mjs#L344), [доски](../../../test/boards.mjs#L50), [секции](../../../test/sections.mjs#L3)|workspace|ws|
|tree|[`--archive-tree`](../../../test/domains.mjs#L295)|workspace|ws, tree|
|sess|[`--archive-tracking`](../../../test/domains.mjs#L258), только локально, `seq === 1`|archive-tracking|sess|
|cal|[`--calendar`](../../../test/domains.mjs#L201)|calendar|cal|
|met|[`--metrics`](../../../test/metrics.mjs#L4)|workspace|ws, met|
|x|[`--extras`](../../../test/domains.mjs#L164), [ссылки](../../../test/attachments.mjs#L3); настройки только локально|extras|x|

**Локальный Web.** [Выбор ветвей](../../../scripts/browser.mjs#L280) и [состав групп](../../../scripts/browser.mjs#L517): `0` — без флага, `ext` — `--extended`, `multi` — [отдельный `--multi-web`](../../../test/multi-web.mjs#L107). Сокращения для повторяющихся вызовов:

- `cmp` — все профили, кроме `--web-only`: [динамический `list_${key}s`](../../../scripts/browser.mjs#L233) сверяет число, ID, порядок и заголовки задач, проектов и тегов. Это также весь набор вызовов `--lww`, плюс холодный `sync_status`.
- `rt` — все, кроме `--lww` и `--multi-web`, включая `--web-only`, `--bulk` и `--keyboard`: [локальный обратный путь](../../../scripts/cloud-browser.mjs#L398) вызывает `sync_status`, `create_task`, `get_task`, `delete_task`. `--web-only` заканчивается здесь; `--bulk` и `--keyboard` добавляют к этому `cmp`. `все` — все перечисленные профили. Действия через UI, NgRx или [прямой POST из roundtrip](../../../test/roundtrip.mjs#L95) сами по себе не являются вызовами MCP.
- [После команд](../../../scripts/browser.mjs#L415) сравниваются [проекции NgRx и replay](../../../scripts/browser.mjs#L134), для меню — дерево/порядок, для архива — [также IndexedDB](../../../scripts/browser.mjs#L456). В `rt` удаление — контроль `seq` после чтения, без следующей сверки в SP. `multi` проверяет в том числе итог 19 000 мс, связи и часы после конкурирующих правок. `·` у имени — локальная очередь или таймер, без отдельной сверки в SP. Составные изменения сравниваются на границе группы операций, не после каждой дельты.

**Live.** [Вход и `--queries`](../../../scripts/live.mjs#L134), [выбор режима](../../../scripts/live.mjs#L253), [изоляция](../../../scripts/live.mjs#L281) и [очистка](../../../scripts/live.mjs#L534):

- `вход` — `search_tasks`, `validate_state` дважды с перезапуском в каждом режиме. `web` — самостоятельный `--web` добавляет только `sync_status`. `изол` — общие чтения до или после записи, включая N, T и `R` (`--web-roundtrip`). `группы` — общие для всех 15 доменных флагов от `dom` до `x` в указателе, кроме `sess`.
- Только эти 15 групп принимают **второй** флаг `--web`. [Сверка с SP](../../../scripts/live.mjs#L430) — baseline и вызовы `verify` после записей, через [отдельный pull и сравнение с NgRx/IndexedDB](../../../scripts/cloud-browser.mjs#L228). Это не сравнение результатов всех запросов. После первой ошибки сверки последующие сравнения пропускаются ради очистки, ошибка возвращается в конце. У `·` нет удалённого эффекта; у `sync_now` он проверяется только при переданном ID.
- [R](../../../scripts/live.mjs#L367) — создание через MCP, переименование и добавление минуты **из SP**, проверка `get_task` и удаление через MCP. Это не вызовы `update_task` и `add_time_spent`. В [T](../../../scripts/live.mjs#L502) поля задачи читаются после каждого изменения, в N проверяются содержимое и возврат списка заметок. У N и T нет наблюдателя `--web`.
- В Q проверяются `data` и единый `seq`; у `get_task` ещё заголовок маркера. `get_note`, `get_recurrence`, `get_archived_task` получают буквальные ID `n`, `r`, `a`: допустим `NOT_FOUND`. У `get_tag_stats` допустим `INVALID_PARAMS` только для `TODAY`. Все четыре имеют отдельные положительные ветви на созданных объектах. Для `g` и `h` выбираются ID из списков; отсутствие подходящего объекта не даёт общего права пропустить запрос.
- [В `ws`](../../../test/domains.mjs#L344) при непустом исходном списке досок live пропускает `reorder_boards`. [Заголовок панели](../../../test/boards.mjs#L49) меняют и возвращают независимо от перестановки. [В `edit`](../../../test/domains.mjs#L533) временный проект нужен только при заметках в Inbox; обычная live-изоляция требует пустых заметок. `list_menu` вне `fold` возможен при [независимой инициализации меню](../../../test/domains.mjs#L41). Несовпадение базы, чужие объекты, занятые даты и ошибки синхронизации могут прервать цикл до следующих имён.
- Служебные ветви сверх таблицы: [`--counts` / `--task`](../../../scripts/live.mjs#L214) читают `list_tasks`; [`--inspect-domains`](../../../scripts/live.mjs#L155) — `list_recurring_tasks` и `list_tasks`. [`--recover-domains`](../../../scripts/live.mjs#L49) требует точного префикса журнала: помимо изоляции, `list_tags`, `list_projects`, `sync_status`, по остатку — `get_task`, `get_recurrence`, `pause_recurrence`, `delete_recurrence`, `unschedule_task`, `delete_task`. Это [выборочная очистка](../../../scripts/live.mjs#L348), не новый полный цикл.

## 50 запросов по умолчанию

В `unit ±` приведено [ожидаемое поле](../../../test/queries.test.ts#L229); [общий цикл](../../../test/queries.test.ts#L280) для каждого из 49 имён выполняет `parse` + `execute`, сверяет поля и отвергает лишний ключ. [devices](../../../test/devices.test.ts#L21) отдельно проверяет `listDevices` с подменённым `fetch`, включая отказ на повреждённый ответ. У SDK дополнительно проверены тип массива `devices` и `INVALID_PARAMS`.

|Имя|stdio|SDK|Web|Q|live|OC|HA|unit ±|
|---|---|---|---|---|---|---|---|---|
|`list_devices`|К|К|—|К|—|С|С|devices:21,56|
|`get_last_sync`|К|К|—|К|—|С|С|seq=1, receivedAt=123|
|`list_tasks`|К|К|cmp|К|изол|С|С|id=t|
|`get_task`|Р|Р|rt multi|Р|изол|Р|Р|title=Synthetic|
|`list_link_attachments`|Р|Р|x|К|x|С|С|total=0|
|`list_issue_providers`|К|К|—|К|—|С|С|total=0|
|`list_plugins`|К|К|—|К|—|С|С|total=0|
|`get_plugin_storage_stats`|К|К|—|К|—|С|С|entries=0, plugins=0|
|`list_reminders`|Р|Р|x|К|x|С|С|total=0|
|`list_legacy_reminders`|К|К|—|К|—|С|С|total=0|
|`search_tasks`|К|К|—|Р|вход|С|С|total=1|
|`get_today`|Р|Р|ext plan|К|plan|С|С|total=1|
|`get_inbox`|Р|Р|ext plan|К|plan|С|С|id=t|
|`get_overdue`|К|К|—|К|—|С|С|total=0|
|`get_upcoming`|К|К|—|К|—|С|С|id=b|
|`get_planner`|Р|Р|ext plan x|К|plan|Р−|Р−|total=1|
|`list_projects`|К|К|cmp|К|группы|С|С|total=1|
|`list_menu`|Р|Р|ext fold|К|fold col? ws? menu? back?|С|С|total=0|
|`list_boards`|Р|Р|ws|К|изол ws|С|С|total=0|
|`list_sections`|Р|Р|ws cal|К|изол ws cal|С|С|total=0|
|`get_project`|Р|Р|ext back|К|back|С|С|main=1, backlog=1|
|`get_project_tasks`|Р|Р|ext back ws multi|К|back ws|С|С|id=t|
|`get_project_backlog`|Р|Р|0 ext back multi|К|col back|С|С|id=b|
|`list_tags`|К|К|cmp|К|группы|С|С|total=1|
|`get_tag`|К|К|—|К|—|С|С|title=Tag|
|`get_tasks_by_tag`|К|К|multi|К|—|С|С|total=1|
|`list_notes`|Р|Р|0 ext x|К|изол N edit x|Р|Р|total=1|
|`get_note`|Р|Р|0 x|К?|N col x|Р−|Р−|content=Note|
|`search_notes`|К|К|—|К|—|С|С|total=1|
|`list_recurring_tasks`|К|К|—|К|изол|С|С|total=1|
|`get_recurrence`|Р|Р|0 cal|К?|dom cal|С|С|repeatEvery=1|
|`list_habits`|Р|Р|0 hab x|К|изол hab|С|С|total=1|
|`get_habit`|Р|Р|0 hab x|К|hab|С|С|title=Habit|
|`get_habit_history`|Р|Р|0 hab x|К|hab|С|С|value=3|
|`get_habit_streak`|К|К|—|К|—|С|С|streak=0|
|`list_archived_tasks`|К|К|—|К|изол|С|С|total=1|
|`get_archived_task`|Р|Р|0 tree ws|К?|dom tree|С|С|title=Old|
|`search_archive`|К|К|—|К|—|С|С|total=1|
|`get_time_spent`|К|К|—|К|—|С|С|ms=1250|
|`get_worklog`|К|К|multi|К|—|С|С|total=3|
|`get_work_sessions`|Р|Р|sess ws|К|ws|С|С|total=0|
|`get_daily_stats`|К|К|—|К|—|С|С|ms=3750|
|`get_metric`|Р|Р|met ws|К|met|С|С|metric=null|
|`get_task_settings`|Р|Р|x|К|—|С|С|начало дня 00:00, Markdown включён|
|`get_project_stats`|К|К|—|К|—|С|С|ms=3750|
|`get_tag_stats`|Р|Р|0 tree ws|К?|dom tree|С|С|ms=2500|
|`sync_status`|Р|Р|все|К|web изол группы|Р|Р|tasks=2|
|`sync_pull`|К|К|ext plan back x sess|К|изол plan back fold met|С|С|seq=1|
|`validate_state`|К|К|multi|Р|вход|С|С|valid=true|
|`get_schema_version`|К|К|—|К|—|С|С|schemaVersion=4|

## 112 дополнительных инструментов

Ни одно из этих имён не вызывается в Q или самостоятельном `--web`. В столбцах unit `—` не отменяет общую проверку запрета в read-only. Ссылки на `recovery` относятся к тестам восстановления и отказов, включая частичное выполнение; `partial` не даёт положительной отметки за пакет целиком.

|Имя|stdio|SDK|Web|live|OC|HA|unit +|unit −|
|---|---|---|---|---|---|---|---|---|
|`create_task`|Р|Р|rt multi|T R dom col edit flow timer plan back ws tree cal x|С|С|archive:263|recovery:364|
|`update_task`|Р|Р|0 ws tree cal multi|T col ws tree cal|С|С|hierarchy:110|hierarchy:113|
|`complete_task`|Р|Р|0 tree ws sess|T dom tree|С|С|archive:272|hierarchy:118|
|`reopen_task`|К|К|0|T|С|С|—|—|
|`schedule_task`|К|К|0 ext|T col edit|С|С|archive:292|—|
|`unschedule_task`|Ц|Ц|0 ext cal plan x|T dom col edit plan cal|С|С|archive:298|—|
|`add_time_spent`|Р|Р|0 ext tree ws multi|T dom edit tree|С|С|archive:271|—|
|`delete_task`|Ц|Ц|rt|T R dom col edit flow timer plan back ws tree cal x|С|С|hierarchy:149|hierarchy:131|
|`create_note`|Р|Р|0 ext x|N col edit x|Р|Р|ordering:23|—|
|`update_note`|Р|Р|0 x|N x|Р−|Р−|ordering:26|ordering:27|
|`delete_note`|Р|К|0 ext x|N col edit x|Р|Р|ordering:34|ordering:28|
|`create_menu_folder`|Р|Р|ext fold|fold|С|С|menu:18|menu:21|
|`move_menu_item`|Р|Р|ext fold|fold|С|С|menu:24|menu:22|
|`rename_menu_folder`|Р|Р|ext fold|fold|С|С|menu:25|—|
|`delete_menu_folder`|Р|Р|ext fold|fold|С|С|menu:38|menu:31|
|`add_link_attachment`|Р|Р|x|x|С|С|attachments:288|д attachments:183|
|`update_link_attachment`|Р|Р|x|x|С|С|attachments:288|д attachments:184|
|`remove_link_attachment`|Р|Р|x|x|С|С|attachments:288|д attachments:74|
|`clear_deadline_reminder`|Р|Р|x|x|С|С|integrations:227|integrations:233|
|`update_task_settings`|Р|Р|x|—|С|С|settings:11|settings:16|
|`create_metric`|Р|Р|met ws|met|С|С|metrics:195|д metrics:115|
|`update_metric`|Р|Р|met ws|met|С|С|metrics:195|д metrics:116|
|`log_focus_session`|Р|Р|met ws|met|С|С|metrics:195|д metrics:118|
|`delete_metric`|Р|Р|met ws|met|С|С|metrics:195|д metrics:63|
|`create_board`|Р|Р|ws|ws|С|С|д boards:101|д boards:143|
|`rename_board`|Р|Р|ws|ws|С|С|д boards:122|д boards:145|
|`rename_board_panel`|Р|Р|ws|ws|С|С|д boards:169|д boards:208|
|`reorder_boards`|Р|Р|ws|ws?|С|С|д boards:234|д boards:246|
|`delete_board`|Р|Р|ws|ws|С|С|д boards:132|д boards:146|
|`create_section`|Р|Р|ws cal|ws cal|С|С|д sections:53|д sections:273|
|`update_section`|Р|Р|ws|ws|С|С|д sections:66|д sections:276|
|`reorder_sections`|Р|Р|ws|ws|С|С|д sections:94|д sections:120|
|`add_task_to_section`|Р|Р|ws cal|ws cal|С|С|д sections:126|д sections:236|
|`remove_task_from_section`|Р|Р|ws cal|ws cal|С|С|д sections:164|д sections:241|
|`delete_section`|Р|Р|ws cal|ws cal|С|С|д sections:81|д sections:80|
|`generate_occurrence`|Р|Р|0 cal|dom cal|С|С|д recurrence:65|д recurrence:80|
|`reorder_projects`|К|К|ext|menu|С|С|д ordering:81|д ordering:89|
|`reorder_tags`|К|К|ext|menu|С|С|д tags:18|д tags:78|
|`skip_occurrence`|Р|Р|0|dom|С|С|д recurrence:207|д recurrence:208|
|`reorder_tasks`|Р|Р|ext plan|plan|С|С|д ordering:46|д ordering:42|
|`reorder_backlog`|Р|Р|ext back|back|С|С|д backlog:72|д backlog:292|
|`move_all_from_backlog`|Р|Р|ext back|back|С|С|д backlog:151|д backlog:267|
|`reorder_today`|Р|Р|ext plan|plan|С|С|д today:130|д today:144|
|`rebase_prepared_task`|Р|Р|ext ·|flow ·|С|С|recovery:369|recovery:396|
|`cancel_prepared_task`|Р|Р|ext ·|flow ·|С|С|recovery:277|recovery:397|
|`plan_for_day`|Р|Р|ext plan x|plan|С|С|д planning:27|д planning:30|
|`reorder_planner`|Р|Р|ext plan|plan|С|С|д planning:36|д planning:35|
|`transfer_planner_task`|Р|Р|ext plan x|plan|С|С|д planner-transfer:40|д planner-transfer:54|
|`move_to_backlog`|Р|Р|0 ext back|col back|С|С|backlog:178|д planning:49|
|`remove_from_backlog`|К|К|0|col|С|С|д planning:50|—|
|`start_timer`|Р|Р|ext ·|timer ·|С|С|recovery:360|—|
|`get_active_timer`|Р|Р|ext ·|timer ·|С|С|recovery:392|—|
|`stop_timer`|Р|Р|ext|timer|С|С|recovery:372|recovery:403|
|`cancel_timer`|Р|Р|ext ·|timer ·|С|С|recovery:404|—|
|`create_subtask`|Р|Р|ext tree ws|edit tree|С|С|hierarchy:108|д hierarchy:44|
|`move_subtask`|Р|Р|ext|edit|С|С|hierarchy:120|hierarchy:119|
|`convert_to_subtask`|Р|Р|ext|edit|С|С|д hierarchy:66|д hierarchy:84|
|`convert_to_main_task`|Р|Р|ext|edit|С|С|д hierarchy:71|д hierarchy:85|
|`pin_note`|К|К|ext|edit|С|С|д ordering:135|д ordering:139|
|`unpin_note`|К|К|ext x|edit x|С|С|ordering:33|ordering:25|
|`reorder_notes`|Р|Р|ext|edit|С|С|д ordering:115|д ordering:124|
|`set_reminder`|К|К|ext|edit|С|С|д planning:70|д planning:57|
|`remove_reminder`|К|К|ext|edit|С|С|д planning:74|д planning:69|
|`remove_time_spent`|Ц|Ц|ext|edit|С|С|д worklog:26|д worklog:80|
|`update_worklog`|Ц|Ц|ext|edit|С|С|д worklog:27|д worklog:82|
|`update_work_session`|Р|Р|ws sess|ws|С|С|sessions:16|sessions:38|
|`round_time_spent`|Р|Р|ext|edit|С|С|д worklog:48|д worklog:85|
|`prepare_task`|Р|Р|ext ·|flow ·|С|С|recovery:266|—|
|`batch_create_tasks`|Р|Р|ext|flow|С|С|—|recovery:117 (partial)|
|`batch_update_tasks`|Р|Р|ext|flow|С|С|—|—|
|`batch_complete_tasks`|Р|Р|ext|flow|С|С|—|—|
|`batch_delete_tasks`|Ц|Ц|ext|flow|С|С|—|recovery:538|
|`duplicate_task`|Р|Р|ext|flow|С|С|—|—|
|`get_pending_operations`|Р|Р|ext ·|flow ·|С|С|recovery:274|—|
|`get_sync_conflicts`|Р|Р|ext ·|flow ·|С|С|—|—|
|`sync_now`|Р|Р|ext|flow|С|С|—|recovery:550|
|`sync_push`|Р|Р|ext|flow|С|С|recovery:212|recovery:207|
|`create_project`|Р|Р|0 ext back ws|col edit? menu back ws|С|С|sessions:10|д projects:98|
|`update_project`|Р|Р|0 ext back|col back|С|С|д projects:35|д projects:100|
|`set_project_hidden`|Р|Р|ext back|back|С|С|д projects:36|д projects:41|
|`set_subtask_visibility`|Р|Р|ext|edit|С|С|hierarchy:56|hierarchy:52|
|`archive_project`|К|К|0|col|С|С|д projects:49|д projects:55|
|`unarchive_project`|К|К|0|col|С|С|д projects:57|д projects:60|
|`complete_project`|К|К|0|col|С|С|д projects:58|д projects:61|
|`reopen_project`|К|К|0|col|С|С|д projects:62|д projects:56|
|`delete_project`|Ц|Ц|0 ext back ws|col edit? menu back ws|С|С|sessions:36|sessions:34|
|`move_task`|Р|Р|0 ws|col ws|С|С|hierarchy:121|—|
|`move_note`|Р|Р|0 x|col x|С|С|ordering:30|—|
|`set_deadline`|Р|Р|0 ws x|col ws x|С|С|sessions:51|sessions:49|
|`remove_deadline`|Р|Р|0 ws cal x|col ws cal x|С|С|sessions:54|—|
|`reschedule_task`|Р|Р|0|col|С|С|—|—|
|`create_habit`|Р|Р|0 hab x|hab|С|С|habits:135|д habits:69|
|`add_habit_time`|Р|Р|0 hab x|hab|С|С|habits:237|habits:238|
|`update_habit`|Р|Р|0 hab x|hab|С|С|habits:333|habits:240|
|`increment_habit`|Р|Р|0 hab x|hab|С|С|habits:333|д habits:76|
|`decrement_habit`|Р|Р|0 hab|hab|С|С|д habits:49|д habits:77|
|`set_habit_value`|Ц|Ц|0 hab|hab|С|С|д habits:44|д habits:74|
|`delete_habit`|Р|Р|0 hab x|hab|С|С|habits:333|д habits:73|
|`create_tag`|Ц|Ц|0 ext fold ws tree multi|dom menu fold tree|С|С|hierarchy:116|д tags:75|
|`update_tag`|К|К|0|dom|С|С|д tags:16|д tags:76|
|`add_tag_to_task`|Р|Р|0 tree ws multi|dom tree|С|С|hierarchy:117|д tags:48|
|`remove_tag_from_task`|Р|Р|0 tree ws|dom tree|С|С|hierarchy:126|д tags:53|
|`delete_tag`|Ц|Ц|0 ext fold ws tree|dom menu fold tree|С|С|д tags:26|д tags:49|
|`archive_task`|Р|Р|0 tree ws sess|dom tree|С|С|archive:153|archive:151|
|`restore_task`|Р|Р|0 tree ws sess|dom tree|С|С|archive:278|д archive:468|
|`plan_for_today`|Р|Р|0 ext plan cal|dom plan cal|С|С|—|—|
|`create_recurrence`|Р|Р|0 cal|dom cal|С|С|recurrence:60|recurrence:58|
|`update_recurrence`|Р|Р|0|dom|С|С|д recurrence:240|д recurrence:251|
|`resume_recurrence`|Ц|Ц|0 cal|dom cal|С|С|д recurrence:243|д recurrence:294|
|`pause_recurrence`|К|К|0 cal|dom cal|С|С|д recurrence:252|д recurrence:292|
|`delete_recurrence`|Ц|Ц|0 cal|dom cal|С|С|д recurrence:269|д recurrence:291|
|`remove_from_today`|Р|Р|0 ext plan cal|dom plan cal|С|С|—|—|

## Пробелы и границы доказательства

- **Compose:** у 26 из 50 запросов в обоих транспортах только `К`. Среди дополнительных имён `К` или `Ц` у 26 в stdio и 27 в SDK. Например, `reorder_projects` и `reorder_tags` проверяют ID дерева, а порядок отдельно сопоставляет Web. После `update_worklog` и `remove_time_spent` читают лишь результат `round_time_spent`. У `delete_note` возврат исходного списка проверяет N через stdio, а не цикл квитанций SDK.
- **Локальный Web:** даже со всеми профилями нет положительного вызова 19 запросов: `list_devices`, `get_last_sync`, `list_issue_providers`, `list_plugins`, `get_plugin_storage_stats`, `list_legacy_reminders`, `search_tasks`, `get_overdue`, `get_upcoming`, `get_tag`, `search_notes`, `list_recurring_tasks`, `get_habit_streak`, `list_archived_tasks`, `search_archive`, `get_time_spent`, `get_daily_stats`, `get_project_stats`, `get_schema_version`. Только `0` и `ext` оставляют также 21 дополнительное имя: ссылки, `clear_deadline_reminder`, `update_task_settings`, метрики, доски, секции и `update_work_session` (строки `x`, `met`, `ws`, `cal`, `sess` без `0` и `ext`).
- **Облако:** нет `update_task_settings`; для `reorder_boards` нужна пустая база досок. У `reopen_task` есть T, но нет доменного цикла с наблюдателем SP. Восемь локальных имён с `·` проверяются через MCP. У обоих внешних клиентов остальные 154 имени имеют лишь проверку каталога и схем.
- **Без положительной unit-ветви даже с учётом доменных функций и HTTP-стенда (11):** `reopen_task`, `reschedule_task`, `plan_for_today`, `remove_from_today`, `batch_create_tasks`, `batch_update_tasks`, `batch_complete_tasks`, `batch_delete_tasks`, `duplicate_task`, `get_sync_conflicts`, `sync_now`. Из них у `batch_create_tasks`, `batch_delete_tasks`, `sync_now` есть частичный результат или отказ. У `generate_occurrence` проверена функция `occurrence`, не весь `runFlow`.
- **Есть unit +, нет отдельного unit − (14):** `schedule_task`, `unschedule_task`, `add_time_spent`, `create_note`, `rename_menu_folder`, `remove_from_backlog`, `start_timer`, `get_active_timer`, `cancel_timer`, `prepare_task`, `get_pending_operations`, `move_task`, `move_note`, `remove_deadline`. Вместе с восемью именами без обеих ветвей это 22 пропуска по критерию таблицы.

### Как перепроверить состав без сборки

Из корня репозитория, Node ≥24. Проверка сверяет точные имена и порядок примеров, а не выполнение сценариев. Для проверки профиля пройти от развилки в указателе к `callTool`, включая `read`, `write`, `task`, `remove`, массивы имён и обратный вызов `verify`.

```sh
NODE_TLS_REJECT_UNAUTHORIZED=1 node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { examples, writeExamples, extendedExamples } from './test/examples.ts';
const read = file => readFileSync(file, 'utf8');
const registry = ['queries', 'commands', 'flows'].flatMap(key => {
  const body = read(`src/${key}.ts`).split(`export const ${key} = {`)[1].split('\n};')[0];
  return [...body.matchAll(/^  (\w+):/gm)].map(m => m[1]);
});
assert.match(read('src/server.ts'), /\.\.\.diagnostics/);
registry.push('list_devices','get_server_status','list_restore_points');
const names = [examples, writeExamples, extendedExamples].flatMap(Object.keys);
const doc = read('docs/ru/research/tool-evidence.md');
const rows = [...doc.matchAll(/^\|`(\w+)`\|/gm)].map(m => m[1]);
assert.equal(new Set(rows).size, 162);
assert.deepEqual(rows, names.filter(n=>!['get_server_status','list_restore_points'].includes(n)));
assert.deepEqual(names.toSorted(), registry.toSorted());
JS
```
