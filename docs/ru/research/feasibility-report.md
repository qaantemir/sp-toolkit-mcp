# Реализуемость: транспорт отделим, replay зависит от приложения

[English](../../en/research/feasibility-report.md) · [Документация](../README.md)

Исторический анализ PoC. Обновление alpha.1: повторная сверка HEAD дала тот же SHA.
В [архитектуре](../architecture.md) описан действующий Node-host девяти meta-reducers,
включая NgRx в runtime. Прежняя гипотеза о невозможности replay addTask в Node
снята для проверенного сценария. Полное воспроизведение SP по-прежнему не доказано.
Актуальные проверки и границы — [матрица функций](../features.md).

База всех путей: [SP 20.4.0, 6104ba7](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8).
`packages/shared-schema/src/schema-version.ts`: CURRENT = PROJECT_DELETE_WINS = 4.
Проверены каталоги `docs/sync-and-op-log`, `packages/{sync-core,sync-providers,shared-schema,super-sync-server}`.
[API reference](https://super-productivity.com/docs/reference/api/) доступна (200);
для wire-контрактов основа — [схемы](../../../vendor/supersync-http-contract.ts) и
`packages/super-sync-server/src/sync/sync.routes*.ts`, а не описание локального API.
Проверены README: [daxrpm](https://github.com/daxrpm/superproductivity-mcp-offline)
читает файл Nextcloud, [b0x42](https://github.com/b0x42/Super-Productivity-MCP)
использует bridge, [mrswer](https://github.com/mrswer/super-productivity-rest-mcp)
и [Go bridge](https://github.com/CameronBrooks11/super-productivity-local-gobridge)
оборачивают Local REST. Их работоспособность не тестировалась.

## Контракт

`packages/sync-providers/src/super-sync/super-sync.model.ts` задаёт облако
`https://sync.super-productivity.com`. В `super-sync.ts` клиент передаёт
Authorization: Bearer JWT. Пользователь получает его отдельно (passkey/magic link,
`src/api.ts` сервера); PoC не логинится и не обновляет токен. Ниже маршруты
`/api/sync`, все с таким JWT, кроме WS после обмена билета. Клиент реализует только первую строку.

|Метод и путь|Запрос → результат|
|---|---|
|GET /ops|sinceSeq≥0, limit 1–1000 (500), excludeClient?, appVersion? → ops[{serverSeq,receivedAt,op}], latestSeq, hasMore, gapDetected?, snapshotVectorClock?, serverTime?, capabilities?|
|POST /ops|clientId, ops[1..100], lastKnownServerSeq?, requestId? → результаты по операциям, latestSeq, возможные встречные ops|
|POST /snapshot|state, clientId, reason initial/recovery/migration, vectorClock, schemaVersion, isPayloadEncrypted, opId?, snapshotOpType?, repairBaseServerSeq?, isCleanSlate? → success/seq либо ошибка; clean slate требует opId|
|GET /status|→ latestSeq, devicesOnline, snapshotAge?, storageUsedBytes, storageQuotaBytes|
|GET /devices|→ devices[{clientId,lastSeenAt}]|
|GET /restore-points|limit → restorePoints[{serverSeq,timestamp,type,clientId,description?}]|
|GET /restore/:serverSeq|→ snapshot с state и serverSeq, не поток обычных дельт|
|POST /ws-ticket|clientId в query → одноразовый билет для /ws; уведомления не заменяют pull|
|DELETE /data|→ success; удаление данных, запрещено|

`POST /api/replace-token` инвалидирует прежние полномочия; не нужен читателю.
Capture и connect — отдельные процессы выдачи доступа, не источник журнала.
Облако: без секретов GET /api/sync/ops?sinceSeq=0&limit=1 дал 401,
GET /api/server-info — 404. Это подтверждает маршрут и проверку доступа,
но не версию, квоты, лимиты подписки или успешную синхронизацию.

GET /ops в исходниках ограничен 200 запросами/минуту; некорректный query — 400.
excludeClient исключает свои записи и вызывает touchDevice, поэтому отсутствует.
После каждой страницы курсор — последний применённый serverSeq, не latestSeq.
401/403 требуют проверки токена, 429/5xx и timeout — отказ до следующего ручного запуска.
Автоматических повторов нет. При компакции сервер может начать с более нового
снимка и вернуть агрегированные часы. Нельзя считать разрыв пустым диапазоном.
PoC отвергает такой ответ. Для поддержки нужен проверенный checkpoint, его frontier,
новая временная проекция и атомарная замена только после полного replay.

`serverSeq` — порядок доставки, не причинность. Часы инкрементируются клиентом,
сервер может обрезать компоненты. В `packages/sync-core/src/conflict-resolution.ts`
есть разрешение конфликтов; для конкурирующих правок нужны также правила приложения
(LWW по полям, удаление проекта, порядок и членство). PoC требует доминирования
часов и роста компонента автора; отсутствие старой компоненты тоже останавливает чтение.

## E2EE

`src/app/op-log/sync/operation-encryption.service.ts`: JSON.stringify(payload)
→ [encrypt](../../../vendor/encryption.ts), в обратную сторону decrypt → JSON.parse →
проверка метаданных. Полный state шифруется как JSON до POST /snapshot.
Сервер помещает его в `[SP_ALL] Load(import) all data`, ALL. Обычный capture
формирует `{actionPayload,entityChanges}` без `type` и `meta` (operation-log.effects.ts).
Это не JSON Patch; поля clearedFields тоже имеют семантику.

Base64: соль 16, IV 12, AES-GCM с тегом; Argon2id (65536 KiB, 3, 1).
Нет отдельного байта версии. Старый PBKDF2/SHA-256 (1000 итераций) без префикса
соли: выбор по длине и fallback upstream. Ключи кешируются только в процессе.
Ошибка аутентификации или невалидный JSON → DECRYPT без вывода исходных данных.
Legacy отдельно не проверен. Новые форматы и старые схемы не заявлены.

## Повторное использование

Upstream MIT, [уведомление](../../../vendor/LICENSE) сохраняется при распространении
копий и извлечённого тестового обработчика. Таблица — оценка по исходникам, не
гарантия работоспособности всех пакетов в Node.

|Модуль|Стратегия, зависимости|Объём / риск при обновлении|
|---|---|---|
|sync-core, encryption|Неизменённые encryption.ts, encryption/{argon2,legacy,web-crypto,session-cache,decrypt-failure}, sync-logger и web-crypto-error из src. Node WebCrypto, hash-wasm, noble, без Angular|малый / средний; повторять oracle и legacy fixtures|
|shared-schema|два supersync-http-*.ts из src, Zod без Angular; migrate не подключён|малый / средний|
|sync-providers|адаптирован только GET через fetch; полный provider имеет также запись и host dependencies|малый / средний, сверять headers и pagination|
|Persistent actions|извлечение контрактов TypeScript, оригинальные creators NgRx|средний / высокий, runtime-поля проверять fixtures|
|Reducers|один оригинальный handler в Node с NgRx и Angular compiler только в тесте|большой / высокий для всего приложения|
|Meta-reducers|нужна цепочка root-store/meta, включая каскады task/project/tag|большой / высокий, не переносить изолированно|
|Selectors|независимая проекция вместо NgRx; нет today/planner|средний / высокий для дат, timezone и порядка|
|Effects|не запускать Angular DI, отличить уже записанные производные операции от локальных эффектов|большой / высокий, риск двойного применения|
|Archive|replay-coordinator требует host dispatch и archiveSideEffects после успешных reducers|большой / высокий, нельзя выводить полный worklog только из active tasks|

`src/app/op-log/sync/verify-decrypted-op-integrity.ts` зависит от MODEL_CONFIGS,
миграций, typia-валидации и проверок footprint. Защита AES-GCM payload сама по себе
не связывает все внешние поля. Ключевой блокер MVP — нет доказательства эквивалентности
этой проверки, корневого replay и архива на настоящем экспорте.

## Покрытие каталога

[132 декларации](operation-catalog.md), а не 132 доказанных перехода. Дополнительно
`features/project/project.service.ts` при копировании подменяет meta upsertTaskRepeatCfg
на CRT; `op-log/core/action-types.enum.ts` содержит также системные и динамические типы.
Полный словарь `packages/shared-schema/src/entity-types.ts`:
TASK, PROJECT, TAG, NOTE, GLOBAL_CONFIG, SIMPLE_COUNTER, WORK_CONTEXT, TIME_TRACKING,
TASK_REPEAT_CFG, ISSUE_PROVIDER, PLANNER, MENU_TREE, METRIC, BOARD, SECTION,
REMINDER, PLUGIN_USER_DATA, PLUGIN_METADATA, MIGRATION, RECOVERY, ALL.
Отдельного HABIT нет; эквивалентность счётчика привычке не доказана. Архив —
в том числе BATCH/ALL, genesis MIGRATION/RECOVERY не равен сетевому SYNC_IMPORT.
Для остальных строк пока нет полного графа побочных эффектов и тестов.
