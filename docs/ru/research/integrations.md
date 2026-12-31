# Провайдеры, плагины и напоминания · SP 20.4.0, схема 4

[English](../../en/research/integrations.md) · [Документация](../README.md)

Проверена ревизия `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`.
[Модуль](../../../src/integrations.ts) работает с уже полученным состоянием SuperSync.
Он не подключается к провайдерам, не запускает плагины и не доставляет уведомления.
Проверка синтетическая: исходники, NgRx и запросы. Независимая сверка этих
переходов с SP Web и облаком в это исследование не входит.

## Публичные проекции

Для списков — `limit` (1–100, по умолчанию 20) и `offset` (от 0).
Пример: `list_plugins` с `{"limit":10,"offset":0}`. Статистика принимает `{}`.

|Запрос|Функция|Результат|
|---|---|---|
|`list_issue_providers`|`issueProviderRows`|`id`, `issueProviderKey`, `isEnabled` в порядке `ids`. Для `plugin:…` возвращается категория `PLUGIN`.|
|`list_plugins`|`pluginMetadataRows`|`id`, `isEnabled` в порядке записей метаданных. Это сохранённый выбор пользователя, а не список запущенных плагинов.|
|`get_plugin_storage_stats`|`pluginUserDataSummary`|`entries` — число записей; `plugins` — число разных владельцев до первого `:`. Владелец может отсутствовать в метаданных.|
|`list_legacy_reminders`|`legacyReminderRows`|`id`, `type` (`TASK` или `NOTE`), `relatedId`, `remindAt` из старого массива снимка. Ссылка может быть устаревшей.|
|`list_reminders`|`reminderRows`|`taskId`, `kind` (`schedule` или `deadline`), `remindAt` в Unix-мс. Сначала расписание, затем дедлайн, в каждой группе порядок задач.|

Проекции исключают настройки, адреса, локальные пути, поисковые выражения,
названия напоминаний, ключи и содержимое хранилища. Даже суффикс ключа
плагина — произвольный пользовательский текст. Указание ключа или поля для
извлечения не поддерживается. Идентификаторы ограничены `A–Z a–z 0–9 _ -`,
до 255 символов; исключены имена прототипа, `null` и `undefined`. Для
публичных ID дополнительно отсекаются характерные форматы учётных данных
и непрерывные буквенно-цифровые участки от 28 символов. Это уже, чем
[проверка манифеста SP][manifest]. Отсутствующий срез — `MISSING_SLICE`,
неверная форма — `SNAPSHOT`, нарушенные связи или индекс — `REFERENCE`.
Пустой массив и отсутствие среза различаются.

## Контракт входящих операций

В [реестре][registry] `issueProvider` — адаптер `ids` + `entities`, а
`pluginMetadata`, `pluginUserData` и `reminders` — самостоятельные массивы.
См. [модели снимка][models], [валидаторы][validators] и [HTTP-схему][http].
Имена сверены с [ActionType][types], коды — с [OpType][ops].
[Захват][capture] переносит свойства действия без `type` и `meta` в
`actionPayload`; для этих действий [список `entityChanges` пуст][changes].
Первая позиция `entityIds` становится `entityId`. Одиночная операция допускает
отсутствие `entityIds` или массив ровно из своего ID. У групповых операций
требуется точный упорядоченный список из 1–1000 уникальных ID, даже если
выбран один провайдер.

`applyIntegration` сверяет незашифрованные метаданные с расшифрованным
payload. Проверяются точная оболочка, разрешённые поля, ссылки и полное
состояние после вызова оригинального reducer с [метаданными replay][converter].
Ошибки
`DELTA`, `UNSUPPORTED`, `REFERENCE`, `REDUCER` не содержат входных значений.
Неизвестные переходы, произвольные патчи, LWW и побочные дельты не допускаются.

|Действие|Сущность / код|Поддержанная форма|
|---|---|---|
|`[IssueProvider/API] Add IssueProvider`|`ISSUE_PROVIDER / CRT`|Новый `issueProvider.id`; только современный провайдер плагина с согласованным `pluginId`, ключом и непрозрачным объектом `pluginConfig`.|
|`[IssueProvider/API] Update IssueProvider`|`ISSUE_PROVIDER / UPD`|`issueProvider: {id, changes}`; непустое подмножество общих типизированных полей, без смены ID, вида и конфигурации подключения.|
|`[IssueProvider/API] Sort IssueProviders First`|`ISSUE_PROVIDER / MOV`|Провайдеры из `ids` переходят в начало списка в указанном порядке. Остальные сохраняют относительный порядок.|
|`[Task Shared] deleteIssueProvider`, `deleteIssueProviders`|`ISSUE_PROVIDER / DEL`|`issueProviderId` или `ids`, `taskIdsToUnlink: []`. Только при отсутствии связей с активными задачами и обоими архивами.|
|`[Plugin] Upsert Metadata`, `[Plugin] Upsert User Data`|`PLUGIN_METADATA`, `PLUGIN_USER_DATA` / `UPD`|`pluginMetadata: {id, isEnabled}` или `pluginUserData: {id, data}`. Полная замена на месте или добавление в конец.|
|`[Plugin] Delete Metadata`, `[Plugin] Delete User Data`|те же / `DEL`|`pluginId` — точный существующий ID в соответствующем массиве. Для данных это может быть составной ключ.|
|`[Task Shared] clearDeadlineReminder`|`TASK / UPD`|`taskId` существующей задачи с `deadlineRemindAt`. Снимается только это напоминание.|

### Границы совместимости

- **Провайдеры.** [Creators][provider-actions], [модель][provider-model] и
  [reducer][provider-reducer] различают добавление, частичное изменение и
  сортировку. Проверяются индекс, `defaultProjectId`, `defaultTagIds` и
  `issueProviderId` активных задач. В отличие от [валидатора SP][forward],
  этот модуль принимает только известные ключи и ограниченный формат `plugin:…`.
  Для встроенных провайдеров доступны заголовки и общие поля обновления,
  например [закрепление поиска][pin]. Создание встроенного провайдера,
  [сохранение всей формы][editor], переход из старого формата через
  `withPluginShape` и изменения `pluginConfig` исключены. Изменение
  конфигурации может включать [действия календаря][calendar]. Для удаления
  [создатели][delete-actions] передают подсказку, но [meta-reducer][unlink]
  дополнительно сканирует активные задачи получателя, а [обработчик][archive]
  вызывает [отвязку в архиве][archive-tasks]. Поэтому даже пустая подсказка
  не разрешает пропустить эти проверки. Связанные удаления требуют реализации
  и сверки обеих частей каскада. Локальный [OAuth effect][oauth] не создаёт
  дополнительной операции синхронизации.
- **Плагины.** [Модели][plugin-model], [creators][plugin-actions] и reducers
  [метаданных][plugin-meta] и [данных][plugin-data] не объединяют записи.
  [Ключ][keys] — `pluginId` или `pluginId:key`; двоеточия внутри `key`
  допустимы. [Сервис][persist] удаляет каждый ключ отдельной операцией.
  Строка переносится как есть, без вызова [кодека][codec], распаковки и
  интерпретации. Запрос статистики читает только идентификаторы. Клиентский
  [hook][hook] наблюдает срез, но сам не создаёт операций.
- **Напоминания.** Для [старой модели][legacy] [reducer][legacy-reducer]
  обрабатывает лишь `loadAllData`. Самостоятельный `REMINDER` не подтверждён
  как обычная дельта. [Миграция][migration] старой копии отдельна от replay.
  [Сервис][reminders] собирает напоминания по [двум селекторам][selectors]
  для незавершённых задач неархивных проектов; у задачи возможны оба вида.
  Настройки доставки и локальное подавление окна здесь не учитываются.
  [Снятие напоминания дедлайна][clear] проходит через [meta-reducer][deadline].
  [Effect завершения][done] может породить отдельное действие; самостоятельно
  создавать его при воспроизведении завершения нельзя.

Настройки подключений, миграцию старой базы и управление данными плагинов
выполняют в оригинальном SP. Если журнал вышел за указанные границы, чтение
останавливается: продолжать с пропущенным событием нельзя.

## Подключение и проверка

- [Генератор][generator]: `issueProvider: 'issue/store/issue-provider'`,
  `pluginMetadata: '../plugins/store/plugin-metadata'`,
  `pluginUserData: '../plugins/store/plugin-user-data'`. Для напоминания дедлайна
  уже используется `taskSharedDeadlineMetaReducer`. Для legacy-массива отдельный
  reducer дельт не нужен.
- [Состояние](../../../src/state.ts): `validateIntegrations(s)` при валидации,
  `integrationTypes` и `applyIntegration` при replay. Для индекса
  [каталога](../../../scripts/catalog.mjs) — `integrations`.
- [Фабрика](../../../test/examples.ts): `issueProvider: group()`, `pluginMetadata: []`,
  `pluginUserData: []`, `reminders: []`. [Запросы](../../../src/queries.ts)
  используют `page` и `list` для списков, `{}` для статистики.
- Сверка AST для десяти названий, `entityType`, путей ID, кода операции и
  `isBulk` с pinned creators дала 10/10 совпадений. [Тесты](../../../test/integrations.test.ts)
  проигрывают синтетические операции через диспетчер и проверяют отказы,
  сохранение скрытых полей, границы каскадов и публичные результаты.
  Локальный запуск без сборки: `node_modules/.bin/vitest run --no-cache test/integrations.test.ts test/queries.test.ts test/sessions.test.ts`.

[registry]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/core/entity-registry.ts#L246-L346
[models]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/model/model-config.ts#L49-L140
[validators]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/validation/validation-fn.ts#L159-L196
[http]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/shared-schema/src/supersync-http-contract.ts#L56-L77
[types]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/core/action-types.enum.ts
[ops]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/sync-core/src/operation.types.ts#L5-L10
[capture]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L264-L346
[changes]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-capture.service.ts#L239-L262
[converter]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/operation-converter.util.ts#L403-L430
[forward]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/validation/validation-fn.ts#L59-L114
[provider-actions]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/issue/store/issue-provider.actions.ts#L9-L63
[provider-model]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/issue/issue.model.ts#L145-L262
[provider-reducer]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/issue/store/issue-provider.reducer.ts#L344-L438
[editor]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/issue/dialog-edit-issue-provider/dialog-edit-issue-provider.component.ts#L260-L283
[pin]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/issue-panel/issue-provider-tab/issue-provider-tab.component.ts#L236-L260
[calendar]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/calendar-integration/time-block/time-block-sync.effects.ts#L249-L261
[delete-actions]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L574-L597
[unlink]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/issue-provider-shared.reducer.ts#L17-L75
[archive]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L481-L506
[archive-tasks]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/task-archive.service.ts#L506-L533
[oauth]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/oauth/plugin-oauth-lifecycle.effects.ts#L47-L104
[manifest]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/util/validate-manifest.util.ts#L29-L41
[plugin-model]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/plugin-persistence.model.ts#L25-L53
[plugin-actions]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/store/plugin.actions.ts
[plugin-meta]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/store/plugin-metadata.reducer.ts
[plugin-data]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/store/plugin-user-data.reducer.ts
[keys]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/util/plugin-persistence-key.util.ts#L16-L44
[persist]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/plugin-user-persistence.service.ts#L280-L311
[codec]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/util/plugin-data-codec.ts#L115-L140
[hook]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/plugin-hooks.effects.ts#L398-L435
[legacy]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/reminder/reminder.model.ts
[legacy-reducer]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/reminder/store/reminder.reducer.ts
[migration]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/reminder/migrate-legacy-task-reminders.util.ts
[reminders]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/reminder/reminder.service.ts#L88-L116
[selectors]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.selectors.ts#L1075-L1091
[clear]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L404-L412
[deadline]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-deadline.reducer.ts#L176-L192
[done]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task-reminder.effects.ts#L104-L146
[generator]: ../../../scripts/reducers.mjs
