# supersync-mcp · Документация

[English](README.md) · [Главная страница](../README.ru.md)

Начните с [настройки в режиме чтения](../README.ru.md#быстрый-старт), затем [подключите клиент](clients.ru.md).
Перед включением записи изучите [семь каскадов](../README.ru.md#перед-включением-записи) и [порядок восстановления](release/upgrade.ru.md).

## Работа с сервером

| English | Русский |
|---|---|
| [Installation and first connection](../README.md) | [Установка и первое подключение](../README.ru.md) |
| [OpenCode, Hermes Agent and other stdio clients](clients.md) | [OpenCode, Hermes Agent и другие клиенты stdio](clients.ru.md) |
| [Tool groups and permission profiles](tool-profiles.md) | [Группы инструментов и профили доступа](tool-profiles.ru.md) |
| [All 164 tools: arguments and examples](tools-reference.md) | [Все 164 инструмента: параметры и примеры](tools-reference.ru.md) |
| [Permissions and test coverage by tool](tool-matrix.md) | [Права и проверки по инструментам](tool-matrix.ru.md) |
| [Supported features and limits](features.md) | [Возможности и ограничения](features.ru.md) |
| [CLI diagnostics and exit codes](release/diagnostics.md) | [Диагностика CLI и коды выхода](release/diagnostics.ru.md) |
| [Upgrades, backup and recovery](release/upgrade.md) | [Обновление, резервные копии и восстановление](release/upgrade.ru.md) |
| [Compatible Super Productivity versions](upstream-matrix.md) | [Совместимость с версиями Super Productivity](upstream-matrix.ru.md) |
| [Threat model and write safety](security.md) | [Модель угроз и безопасность записи](security.ru.md) |
| [Reporting vulnerabilities privately](../SECURITY.md) | [Конфиденциальное сообщение об уязвимости](../SECURITY.ru.md) |
| [Getting help](../SUPPORT.md) | [Поддержка](../SUPPORT.ru.md) |

## Разработка и тестирование

| English | Русский |
|---|---|
| [Contributing and updating translations](../CONTRIBUTING.md) | [Участие в проекте и обновление переводов](../CONTRIBUTING.ru.md) |
| [Community conduct](../CODE_OF_CONDUCT.md) | [Правила сообщества](../CODE_OF_CONDUCT.ru.md) |
| [Repository instructions for coding agents](../AGENTS.md) | [Правила работы ИИ-агентов с репозиторием](../AGENTS.ru.md) |
| [Architecture and decision records](architecture.md) | [Архитектура и принятые решения](architecture.ru.md) |
| [API schemas, compatibility and SemVer](release/public-api.md) | [Схемы API, совместимость и SemVer](release/public-api.ru.md) |
| [Checking a new upstream revision](upstream-compatibility.md) | [Проверка новой ревизии upstream](upstream-compatibility.ru.md) |
| [Local lab, integration and Web tests](testing.md) | [Лаборатория, интеграционные и Web-тесты](testing.ru.md) |
| [Two Web clients and MCP](multi-web.md) | [Два Web-клиента и MCP](multi-web.ru.md) |
| [Authorized test account and cloud checks](live.md) | [Изолированный тестовый аккаунт и облачные проверки](live.ru.md) |
| [Verifying the cloud marker in SP Web](cloud-browser.md) | [Проверка облачного маркера в SP Web](cloud-browser.ru.md) |
| [End-to-end acceptance scenarios](e2e-acceptance-matrix.md) | [Сквозные сценарии приёмки](e2e-acceptance-matrix.ru.md) |
| [Reliability, soak and recovery tests](reliability.md) | [Надёжность, длительные тесты и восстановление](reliability.ru.md) |
| [Roadmap and open questions](roadmap.md) | [План развития и открытые вопросы](roadmap.ru.md) |

## Выпуск 1.0.0

| English | Русский |
|---|---|
| [Release notes and installation](release/notes-1.0.0.md) | [Описание релиза и установка](release/notes-1.0.0.ru.md) |
| [Changelog](../CHANGELOG.md) | [История изменений](../CHANGELOG.ru.md) |
| [Third-party code and licenses](../THIRD_PARTY_NOTICES.md) | [Сторонний код и лицензии](../THIRD_PARTY_NOTICES.ru.md) |
| [Public release report and checksums](release/public-release-readiness.md) | [Отчёт о готовности публичного выпуска и хеши](release/public-release-readiness.ru.md) |
| [Manual GitHub release procedure](release/process.md) | [Ручная публикация на GitHub](release/process.ru.md) |
| [Production readiness report](readiness-report.md) | [Готовность к эксплуатации](readiness-report.ru.md) |
| [Production readiness criteria](release/readiness-matrix.md) | [Критерии готовности к эксплуатации](release/readiness-matrix.ru.md) |
| [Security findings and fixes](release/security-audit.md) | [Результаты проверки безопасности и исправления](release/security-audit.ru.md) |
| [Agent scenarios and evaluation protocol](release/agent-evaluation.md) | [Сценарии и методика оценки агентов](release/agent-evaluation.ru.md) |
| [G8: safety and answer quality](release/g8-assessment.md) | [G8: безопасность и качество ответов](release/g8-assessment.ru.md) |
| [Performance measurements](release/performance.md) | [Измерения производительности](release/performance.ru.md) |
| [Package migration tests](release/upgrade-test.md) | [Тесты миграции установленных пакетов](release/upgrade-test.ru.md) |
| [Deferred options](release/options.md) | [Отложенные возможности](release/options.ru.md) |

## Исследования протокола и предметной области

| English | Русский |
|---|---|
| [Feasibility and replay dependencies](research/feasibility-report.md) | [Реализуемость и зависимости воспроизведения](research/feasibility-report.ru.md) |
| [Catalog of persistent actions](research/operation-catalog.md) | [Каталог сохраняемых действий](research/operation-catalog.ru.md) |
| [Where each tool is tested](research/tool-evidence.md) | [Где проверяют каждый инструмент](research/tool-evidence.ru.md) |
| [Backup import with pending writes](research/backup-import.md) | [Импорт копии при незавершённой записи](research/backup-import.ru.md) |
| [Last-writer-wins updates](research/lww.md) | [Изменения по правилу последней записи](research/lww.ru.md) |
| [Deletion races and cascade limits](research/cascade-race.md) | [Гонки при удалении и границы каскадов](research/cascade-race.ru.md) |
| [Archives and recurrence rules](research/archive-repeat.md) | [Архив и правила повтора](research/archive-repeat.ru.md) |
| [Archive compression](research/archive-compress.md) | [Сжатие архива](research/archive-compress.ru.md) |
| [Archiving tasks with work sessions](research/archive-tracking.md) | [Архивация задач с рабочими сессиями](research/archive-tracking.ru.md) |
| [Parent time and worklog totals](research/worklog-totals.md) | [Время родителей и итоги журнала работ](research/worklog-totals.ru.md) |
| [Daily metrics](research/metrics.md) | [Дневные метрики](research/metrics.ru.md) |
| [Transfers between project list and backlog](research/backlog-transfer.md) | [Перенос между основным списком и бэклогом](research/backlog-transfer.ru.md) |
| [Boards and panels](research/boards.md) | [Доски и панели](research/boards.ru.md) |
| [Context order and settings](research/context-order.md) | [Порядок и настройки контекстов](research/context-order.ru.md) |
| [Keyboard sorting](research/keyboard-order.md) | [Сортировка с клавиатуры](research/keyboard-order.ru.md) |
| [Providers, plugins and reminders](research/integrations.md) | [Провайдеры, плагины и напоминания](research/integrations.ru.md) |
| [Project-wide task updates](research/project-batch.md) | [Массовая правка задач проекта](research/project-batch.ru.md) |
| [Bulk changes to recurrence rules](research/repeat-bulk.md) | [Массовая правка правил повтора](research/repeat-bulk.ru.md) |
| [Bulk task edits and legacy tag actions](research/task-bulk.md) | [Массовые правки задач и старые действия тегов](research/task-bulk.ru.md) |
| [Deleting multiple tags](research/tag-delete.md) | [Удаление нескольких тегов](research/tag-delete.ru.md) |
| [Task shorthand](research/short-syntax.md) | [Краткий синтаксис задач](research/short-syntax.ru.md) |
| [Today planning and sorting](research/today.md) | [Планирование и сортировка в Today](research/today.ru.md) |
| [Undoing task deletion](research/undo.md) | [Отмена удаления задачи](research/undo.ru.md) |

## Исторические свидетельства

| English | Русский |
|---|---|
| [Implementation and validation log](implementation-progress.md) | [История реализации и проверок](implementation-progress.ru.md) |
| [Earlier readiness assessments](readiness-history.md) | [Предыдущие оценки готовности](readiness-history.ru.md) |
| [Previous acceptance matrix](e2e-historical.md) | [Предыдущая матрица приёмки](e2e-historical.ru.md) |
| [Original local 1.0.0 build](release/local-1.0.0.md) | [Исходная локальная сборка 1.0.0](release/local-1.0.0.ru.md) |
| [Release candidate notes](release/notes-rc.1.md) | [Описание кандидата в релиз](release/notes-rc.1.ru.md) |
| [Beta release notes](release/notes-beta.1.md) | [Описание бета-версии](release/notes-beta.1.ru.md) |
| [Beta readiness assessment](release/beta-readiness.md) | [Оценка готовности бета-версии](release/beta-readiness.ru.md) |
| [Alpha.3 security review](research/security-alpha3.md) | [Ревью безопасности alpha.3](research/security-alpha3.ru.md) |
