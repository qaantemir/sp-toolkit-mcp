# sp-toolkit-mcp · Documentation

[Русский](../ru/README.md) · [Project home](../../README.md)

[Recovery glossary](../../GLOSSARY.md)

**Current release: [1.3.0](release/notes-1.3.0.md).** See [task batches](features.md),
[upgrade instructions](release/upgrade.md) and [verification history](implementation-progress.md).

Start with the [read-only setup](../../README.md#quick-start), then [connect your client](clients.md).
Before enabling writes, review the [seven cascades](../../README.md#before-enabling-writes) and [recovery steps](release/upgrade.md).

## Using the server

| English | Русский |
|---|---|
| [Installation and first connection](../../README.md) | [Установка и первое подключение](../../README.ru.md) |
| [OpenCode, Hermes Agent and other stdio clients](clients.md) | [OpenCode, Hermes Agent и другие клиенты stdio](../ru/clients.md) |
| [Tool groups and permission profiles](tool-profiles.md) | [Группы инструментов и профили доступа](../ru/tool-profiles.md) |
| [All 164 tools: arguments and examples](tools-reference.md) | [Все 164 инструмента: параметры и примеры](../ru/tools-reference.md) |
| [Permissions and test coverage by tool](tool-matrix.md) | [Права и проверки по инструментам](../ru/tool-matrix.md) |
| [Supported features and limits](features.md) | [Возможности и ограничения](../ru/features.md) |
| [CLI diagnostics and exit codes](release/diagnostics.md) | [Диагностика CLI и коды выхода](../ru/release/diagnostics.md) |
| [Upgrades, backup and recovery](release/upgrade.md) | [Обновление, резервные копии и восстановление](../ru/release/upgrade.md) |
| [Compatible Super Productivity versions](upstream-matrix.md) | [Совместимость с версиями Super Productivity](../ru/upstream-matrix.md) |
| [Threat model and write safety](security.md) | [Модель угроз и безопасность записи](../ru/security.md) |
| [Reporting vulnerabilities privately](../../SECURITY.md) | [Конфиденциальное сообщение об уязвимости](../../SECURITY.ru.md) |
| [Getting help](../../SUPPORT.md) | [Поддержка](../../SUPPORT.ru.md) |

## Contributing and testing

| English | Русский |
|---|---|
| [Contributing and updating translations](../../CONTRIBUTING.md) | [Участие в проекте и обновление переводов](../../CONTRIBUTING.ru.md) |
| [Community conduct](../../CODE_OF_CONDUCT.md) | [Правила сообщества](../../CODE_OF_CONDUCT.ru.md) |
| [Repository instructions for coding agents](../../AGENTS.md) | [Правила работы ИИ-агентов с репозиторием](../../AGENTS.ru.md) |
| [Architecture and decision records](architecture.md) | [Архитектура и принятые решения](../ru/architecture.md) |
| [API schemas, compatibility and SemVer](release/public-api.md) | [Схемы API, совместимость и SemVer](../ru/release/public-api.md) |
| [Checking a new upstream revision](upstream-compatibility.md) | [Проверка новой ревизии upstream](../ru/upstream-compatibility.md) |
| [Local lab, integration and Web tests](testing.md) | [Лаборатория, интеграционные и Web-тесты](../ru/testing.md) |
| [Two Web clients and MCP](multi-web.md) | [Два Web-клиента и MCP](../ru/multi-web.md) |
| [Authorized test account and cloud checks](live.md) | [Изолированный тестовый аккаунт и облачные проверки](../ru/live.md) |
| [Verifying the cloud marker in SP Web](cloud-browser.md) | [Проверка облачного маркера в SP Web](../ru/cloud-browser.md) |
| [End-to-end acceptance scenarios](e2e-acceptance-matrix.md) | [Сквозные сценарии приёмки](../ru/e2e-acceptance-matrix.md) |
| [Reliability, soak and recovery tests](reliability.md) | [Надёжность, длительные тесты и восстановление](../ru/reliability.md) |
| [Roadmap and open questions](roadmap.md) | [План развития и открытые вопросы](../ru/roadmap.md) |

## Releases

| English | Русский |
|---|---|
| [Release 1.3.0](release/notes-1.3.0.md) | [Версия 1.3.0](../ru/release/notes-1.3.0.md) |
| [Candidate 1.3.0-rc.1](release/notes-1.3.0-rc.1.md) | [Кандидат 1.3.0-rc.1](../ru/release/notes-1.3.0-rc.1.md) |
| [Release 1.2.0](release/notes-1.2.0.md) | [Версия 1.2.0](../ru/release/notes-1.2.0.md) |
| [Release 1.1.0](release/notes-1.1.0.md) | [Версия 1.1.0](../ru/release/notes-1.1.0.md) |
| [Candidate 1.1.0-rc.1](release/notes-1.1.0-rc.1.md) | [Кандидат 1.1.0-rc.1](../ru/release/notes-1.1.0-rc.1.md) |
| [Release 1.0.1](release/notes-1.0.1.md) | [Выпуск 1.0.1](../ru/release/notes-1.0.1.md) |
| [First release 1.0.0](release/notes-1.0.0.md) | [Первый выпуск 1.0.0](../ru/release/notes-1.0.0.md) |
| [Changelog](../../CHANGELOG.md) | [История изменений](../../CHANGELOG.ru.md) |
| [Third-party code and licenses](../../THIRD_PARTY_NOTICES.md) | [Сторонний код и лицензии](../../THIRD_PARTY_NOTICES.ru.md) |
| [Archive: public release 1.0.0](release/public-release-readiness.md) | [Архив: публичный выпуск 1.0.0](../ru/release/public-release-readiness.md) |
| [Maintainer guide](maintainer.md) | [Руководство сопровождающего](../ru/maintainer.md) |
| [Release procedure](release/process.md) | [Порядок выпуска](../ru/release/process.md) |
| [Archive: production readiness 1.0.0](readiness-report.md) | [Архив: готовность 1.0.0 к эксплуатации](../ru/readiness-report.md) |
| [Production readiness criteria](release/readiness-matrix.md) | [Критерии готовности к эксплуатации](../ru/release/readiness-matrix.md) |
| [Security findings and fixes](release/security-audit.md) | [Результаты проверки безопасности и исправления](../ru/release/security-audit.md) |
| [Agent scenarios and evaluation protocol](release/agent-evaluation.md) | [Сценарии и методика оценки агентов](../ru/release/agent-evaluation.md) |
| [G8: safety and answer quality](release/g8-assessment.md) | [G8: безопасность и качество ответов](../ru/release/g8-assessment.md) |
| [Performance measurements](release/performance.md) | [Измерения производительности](../ru/release/performance.md) |
| [Replay profile for 1.1.0](release/replay-profile.md) | [Профиль replay для 1.1.0](../ru/release/replay-profile.md) |
| [Package migration tests](release/upgrade-test.md) | [Тесты миграции установленных пакетов](../ru/release/upgrade-test.md) |
| [Deferred options](release/options.md) | [Отложенные возможности](../ru/release/options.md) |

## Protocol and domain research

| English | Русский |
|---|---|
| [Feasibility and replay dependencies](research/feasibility-report.md) | [Реализуемость и зависимости воспроизведения](../ru/research/feasibility-report.md) |
| [Catalog of persistent actions](research/operation-catalog.md) | [Каталог сохраняемых действий](../ru/research/operation-catalog.md) |
| [Where each tool is tested](research/tool-evidence.md) | [Где проверяют каждый инструмент](../ru/research/tool-evidence.md) |
| [Backup import with pending writes](research/backup-import.md) | [Импорт копии при незавершённой записи](../ru/research/backup-import.md) |
| [Last-writer-wins updates](research/lww.md) | [Изменения по правилу последней записи](../ru/research/lww.md) |
| [Deletion races and cascade limits](research/cascade-race.md) | [Гонки при удалении и границы каскадов](../ru/research/cascade-race.md) |
| [Archives and recurrence rules](research/archive-repeat.md) | [Архив и правила повтора](../ru/research/archive-repeat.md) |
| [Archive compression](research/archive-compress.md) | [Сжатие архива](../ru/research/archive-compress.md) |
| [Archiving tasks with work sessions](research/archive-tracking.md) | [Архивация задач с рабочими сессиями](../ru/research/archive-tracking.md) |
| [Parent time and worklog totals](research/worklog-totals.md) | [Время родителей и итоги журнала работ](../ru/research/worklog-totals.md) |
| [Daily metrics](research/metrics.md) | [Дневные метрики](../ru/research/metrics.md) |
| [Transfers between project list and backlog](research/backlog-transfer.md) | [Перенос между основным списком и бэклогом](../ru/research/backlog-transfer.md) |
| [Boards and panels](research/boards.md) | [Доски и панели](../ru/research/boards.md) |
| [Context order and settings](research/context-order.md) | [Порядок и настройки контекстов](../ru/research/context-order.md) |
| [Keyboard sorting](research/keyboard-order.md) | [Сортировка с клавиатуры](../ru/research/keyboard-order.md) |
| [Providers, plugins and reminders](research/integrations.md) | [Провайдеры, плагины и напоминания](../ru/research/integrations.md) |
| [Project-wide task updates](research/project-batch.md) | [Массовая правка задач проекта](../ru/research/project-batch.md) |
| [Bulk changes to recurrence rules](research/repeat-bulk.md) | [Массовая правка правил повтора](../ru/research/repeat-bulk.md) |
| [Bulk task edits and legacy tag actions](research/task-bulk.md) | [Массовые правки задач и старые действия тегов](../ru/research/task-bulk.md) |
| [Deleting multiple tags](research/tag-delete.md) | [Удаление нескольких тегов](../ru/research/tag-delete.md) |
| [Task shorthand](research/short-syntax.md) | [Краткий синтаксис задач](../ru/research/short-syntax.md) |
| [Today planning and sorting](research/today.md) | [Планирование и сортировка в Today](../ru/research/today.md) |
| [Undoing task deletion](research/undo.md) | [Отмена удаления задачи](../ru/research/undo.md) |

## Historical evidence

| English | Русский |
|---|---|
| [Implementation and validation log](implementation-progress.md) | [История реализации и проверок](../ru/implementation-progress.md) |
| [Earlier readiness assessments](readiness-history.md) | [Предыдущие оценки готовности](../ru/readiness-history.md) |
| [Previous acceptance matrix](e2e-historical.md) | [Предыдущая матрица приёмки](../ru/e2e-historical.md) |
| [Original local 1.0.0 build](release/local-1.0.0.md) | [Исходная локальная сборка 1.0.0](../ru/release/local-1.0.0.md) |
| [Release candidate notes](release/notes-rc.1.md) | [Описание кандидата в релиз](../ru/release/notes-rc.1.md) |
| [Beta release notes](release/notes-beta.1.md) | [Описание бета-версии](../ru/release/notes-beta.1.md) |
| [Beta readiness assessment](release/beta-readiness.md) | [Оценка готовности бета-версии](../ru/release/beta-readiness.md) |
| [Alpha.3 security review](research/security-alpha3.md) | [Ревью безопасности alpha.3](../ru/research/security-alpha3.md) |
