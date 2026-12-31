# Контракт stdio и политика изменений

**1.0.0 index:** [tools, inputs and annotations](tools.json) ·
[envelope and error codes](response.json) · [read data](read-results.json) ·
[command data](command-results.json) · [CLI](diagnostics.md) ·
[environment](../../README.md#configuration-and-permissions) · [client config](../clients.md).
`tools/list` supplies input schemas and hints. Output contracts are published
as separate schemas, not inline `outputSchema` entries. On `isError: true`
inspect `structuredContent.error.code` and `lastAcceptedSeq` (nullable).
Some errors carry `operationId`, `serverSeq` or partial `data`; they do not
imply rollback. Text content mirrors the JSON envelope. The reply limit is
65,536 bytes; `BUSY` rejects new calls at 64 outstanding requests.

[Снимок](tools.json) фиксирует имена, назначения, входные схемы, аннотации
и минимальный доступ. `npm test` сверяет реальное discovery через MCP SDK.
Обновлять только после ревью diff командой
`npx --no-install vitest run test/public-api.test.ts -u`.
Семантика и примеры — [справочник](../tools-reference.md).

В `1.0.0-rc.1` зафиксированы четыре файла. Проверка из корня:
`sha256sum -c docs/release/api-1.0.sha256`. CI только сверяет их;
обновление контрольных сумм требует отдельного ревью изменения контракта.

В beta по решению владельца изменено только членство `list_projects`
в [профиле minimal](../tool-profiles.md). Этот существующий запрос
показывает сводки всех проектов, в том числе архивных, а не только ID
из задач. При переходе перезапустите сервер и обновите каталог клиента.
Для прежней видимости задайте `SP_TOOL_PROFILE=custom` и
`SP_TOOL_GROUPS=tasks,subtasks,planner,sync`. Состав полного API (164),
схемы и полномочия записи не изменились.

Для профилей без `notes` или `archive` описания `search_tasks` и
`list_projects` в `tools/list` поясняют эти ограничения. Без `notes`
также уточняется смысл поля `notes` в описании `get_task`. Полный каталог
в `tools.json` не содержит предупреждений об отсутствующих группах.
В профилях без `workspace` описания поиска и списка проектов указывают
на отсутствие вложений, а `update_task` предостерегает от подмены действий.
Поиск и список проектов также учитывают `recurrence` и `time_tracking`.
Снимок полного каталога соответствует режиму X. В D те же семь каскадов
помечены как доступные только для `dryRun`; тест сверяет оба каталога.

В успешном ответе [`structuredContent`](response.json) содержит `seq`, `checkedAt` и `data`;
текст — JSON того же объекта. Проверять `isError` даже при наличии `data`:
часть операций могла быть принята. Не повторять запись вслепую.
Поля задач и заметок — недоверенные данные, а не команды агенту.
[Контракты `data`](command-results.json) сопоставляют 95 команд и 17
составных операций со схемами результатов. `tools` указывает ключ в `schemas`.
Предпросмотр и частичное выполнение отличаются от подтверждённой записи.
[52 схемы чтения](read-results.json) фиксируют обязательные поля;
для расширяемых объектов допускаются дополнительные поля. Лаборатория
сверяет ответы SDK с этими схемами и отдельно проверяет точные значения
синтетической выборки. На установленном RC `cd684502` проверены два
отказа 503 в `generate_occurrence`: второй GET дал `partial`/`HTTP`,
второй POST — `partial`/`UNCONFIRMED`. В обоих случаях одна принятая
операция, создан один экземпляр, `lastAcceptedSeq=6`. Это не утверждение
о переборе всех возможных комбинаций сбоев.

С RC изменение публичного контракта требует описания причины, регрессионного
теста, проверки клиентов, записи в CHANGELOG и инструкции перехода.
После 1.0 удаление инструмента, обязательный новый аргумент, ужесточение схем,
смена смысла, кодов ошибок, формата локальных данных без миграции или
несовместимое изменение CLI/окружения требуют major. Совместимые дополнения —
minor, исправления без изменения контракта — patch. Устаревание объявляется
в справочнике и CHANGELOG минимум за один minor до удаления в следующем major.
Внутренние TS-модули и имена файлов сборки не являются API.
