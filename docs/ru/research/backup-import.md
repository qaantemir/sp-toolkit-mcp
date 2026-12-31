# `BACKUP_IMPORT`: смена корня при незавершённой записи

[English](../../en/research/backup-import.md) · [Документация](../README.md)

**Compose: 2/2.** Новый клиент и полное перечитывание на прежнем подключении
восстановили снимок. Инкрементальное чтение со старого корня остановилось с
`CLOCK` или `ORDER`. В обоих случаях MCP сохранил очередь и таймер и не отправил
старую запись повторно. [Тест](../../../test/backup-import.test.ts) проверяет
входящую операцию, а не восстановление резервной копии через интерфейс SP.

## Контракт SP 20.4.0 · `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`

- [BackupService](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/backup/backup.service.ts#L435-L470)
  создаёт новый `clientId`, часы `{[clientId]: 1}` и UUIDv7 операции. Локальный
  `entityId` равен ID операции. В [запрос снимка](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/sync-providers/src/super-sync/super-sync.ts#L389-L434)
  передаётся `opId`, а не `entityId`. [Зашифрованное состояние](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/operation-log-upload.service.ts#L924-L961)
  передаётся целиком в `state`, без оболочки обычной дельты. Для `BACKUP_IMPORT`
  [reason = `recovery`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/operation-log-upload.service.ts#L1109-L1122),
  `syncImportReason = BACKUP_RESTORE`.
- **Важное отличие лаборатории:** [оригинальный загрузчик](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/operation-log-upload.service.ts#L316-L325)
  запрашивает `isCleanSlate: true`. [HTTP-контракт](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/shared-schema/src/supersync-http-contract.ts#L120-L143)
  допускает отсутствие флага. Тест его опускает и добавляет снимок **того же
  состояния** в собственный одноразовый журнал. История сохраняется. Очистка
  журнала, замена данных и поведение Web после такой очистки не проверялись.
- `POST /api/sync/snapshot` [создаёт](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/sync.routes.snapshot-handler.ts#L232-L254)
  `ALL / [SP_ALL] Load(import) all data` с `opType` из `snapshotOpType`.
  Без этого поля получится `SYNC_IMPORT`, даже при `reason: recovery`.
  В отличие от [причинного `REPAIR`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/sync.service.ts#L419-L450),
  импорт меняет границу допустимого курсора записи. [SP отбрасывает операции,
  не учитывающие импорт](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/sync-import-filter.service.ts#L22-L41).
- `GET /api/sync/ops` [начинает выдачу с импорта](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-download.service.ts#L217-L267)
  даже для ненулевого `sinceSeq` перед ним. `op.vectorClock` содержит только
  нового автора; [агрегат `snapshotVectorClock`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-upload.service.ts#L564-L575)
  в этом эксперименте включал также предыдущих авторов. Он не подтверждает
  принятие конкретного старого запроса.

## Наблюдения на реальном сервере

Оба журнала начались с зашифрованного `SYNC_IMPORT` схемы 4 на seq 1. В первом
создание задачи осталось локальным. Во втором сервер принял создание на seq 2,
клиент проверил запись через GET, но до локального `confirm()` сохранили очередь.
Это остановка перед подтверждением, без имитации сетевого сбоя.

|Состояние очереди|Seq импорта|Чтение со старого курсора|После импорта|
|---|---:|---|---|
|Подготовлена, без POST|2|1 → 2: `CLOCK`|Задачи нет; дельта второго устройства на seq 3|
|Принята, без локального подтверждения|3|1 → 3: `ORDER`; 2 → 3: `CLOCK`|Задача присутствует один раз; дельта на seq 4|

Для каждого `sinceSeq` от 0 до `seq импорта − 1` сервер вернул только новый
снимок с исходным ID и тем же шифртекстом, без `gapDetected: true`. Отдельная
[проверка ID в тестовой БД](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/test-routes.ts#L215-L272)
подтвердила, что прежние операции физически остались. Это пропуск при выдаче,
а не проверка физического удаления истории при compaction.

В [replay MCP](../../../src/client.ts) новый снимок с агрегированными часами
принимается на холодном старте. При обычном pull проверка последовательности
отсекает скачок seq, а часы самой соседней операции не покрывают старые часы.
Полное перечитывание через `pull()` без курсора восстановило базу на том же
подключении. В [MCP](../../../src/server.ts) этому соответствует `sync_pull` с
`{"rebuild":true}`; сам вызов через транспорт в этот тест не входит.
Проверены равенство состояния снимку, состав часов и новый корень `seen`.
После него переименование задачи другим устройством прочитано и инкрементально,
и с нуля.

После переподключения `get_pending_operations` вернул исходный ID и `conflict`,
`get_active_timer` — `detached: true`. `sync_push` для обеих записей и
`rebase_prepared_task` для неотправленной вернули `OUTBOX` без POST.
Шифртексты обеих строк SQLite совпали с исходными и после следующей дельты.
Даже совпадение задачи в снимке не заменяет квитанцию: старый ID недоступен
через обычный журнал. Сохраните каталог очереди и сверьте результат перед
дальнейшей записью. Полное перечитывание само по себе конфликт не закрывает.

## Воспроизведение

В [локальном Compose](../testing.md#реальный-сервер) с образом
`supersync-mcp-lab:6104ba7`, Node 26.13.0 и Vitest 4.1.12:

```sh
NODE_TLS_REJECT_UNAUTHORIZED=1 RUN_SP_LAB=1 node_modules/.bin/vitest run test/backup-import.test.ts
```

Фиксированный адрес `127.0.0.1:19876`, два новых случайных аккаунта, отдельные
пароли E2EE и временные каталоги. После сверки всех ID удалены только эти два
аккаунта по их `userId`; сервер подтвердил оба удаления. Облако не использовалось.
