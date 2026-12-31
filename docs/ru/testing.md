# Изолированный эксперимент

[English](../en/testing.md) · [Документация](README.md)

После сборки Web и MCP запускайте из корня проекта
`NODE_TLS_REJECT_UNAUTHORIZED=1 python3 scripts/web-regression.py "$sp"`.
Сценарий сам обслуживает `.tmp/angular-dist/browser` на 127.0.0.1:4242;
порт должен быть свободен. Выполняет 23 профиля последовательно до первой
ошибки. Для повтора подмножества укажите имена без `--` после пути,
например `base extended after-completion mcp-completion`. Приватный каталог
логов выводится в начале. Не меняйте сборку, пока работает серия.

Дополнительные локальные профили `npm run test:e2e -- "$sp" <флаг>`:
`--archive-issue` создаёт старый лист в пустом IndexedDB до первого импорта,
`--archive-compress-tree` проверяет сумму двух детей, `--lww` после сжатия
проверяет правила с числовым курсором. Для каждого нужен отдельный одноразовый аккаунт.

Оба прогона `npm run test:e2e -- "$sp"` и `npm run test:e2e -- "$sp" --extended`
обязательны. Второй использует свежий аккаунт для иерархии, пакетов, таймера и
планировщика. Запускайте последовательно: общие ограничения сервера действуют
и при нескольких аккаунтах. Внешние клиенты проверяются [отдельно](clients.md).

Для CI без Docker `npm test` запускает [HTTP-стенд](../../test/client.test.ts).
Это имитация сервера на loopback с настоящими upstream Zod и шифрованием. Пароли
генерируются заново. Oracle — тело обработчика `on(updateTaskUi, …)` из task.reducer.ts,
оригинальные task.adapter.ts и cleared-update-fields.ts, исполняемые NgRx 22.0.1.
Пересобрать oracle и индекс можно из проверенного checkout:

```sh
sp=$(mktemp -d)
git -C "$sp" init -q
git -C "$sp" fetch --depth=1 https://github.com/super-productivity/super-productivity 6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8
git -C "$sp" checkout --detach FETCH_HEAD
node scripts/oracle.mjs "$sp" > test/oracle.js
node scripts/catalog.mjs "$sp" > docs/en/research/operation-catalog.md
node scripts/catalog.mjs "$sp" --ru > docs/ru/research/operation-catalog.md
```

## Реальный сервер

В одноразовой изолированной VM с Docker Compose, после checkout выше:

```sh
docker build -t sp-toolkit-mcp-lab:6104ba7 -f "$sp/packages/super-sync-server/Dockerfile" "$sp"
export LAB_DB_PASSWORD=$(openssl rand -hex 32)
export LAB_JWT_SECRET=$(openssl rand -hex 32)
docker compose up -d --wait --wait-timeout 180
NODE_TLS_REJECT_UNAUTHORIZED=1 RUN_SP_LAB=1 npm test
```

Не использовать общую БД: TEST_MODE открывает служебные маршруты. БД в tmpfs,
останавливать только после завершения эксперимента: при остановке данные пропадут.
Тестовый producer в [lab.test.ts](../../test/lab.test.ts) создаёт случайную учётную
запись только на 127.0.0.1:19876, передаёт зашифрованные синтетические данные через
snapshot и ops; проверяет базу, дельту и повторное чтение с нуля. Он не входит в пакет.
Нельзя подменять им проверку официального клиента.

## Сравнение с официальным клиентом

После запуска Compose собрать dev-версию в отдельном checkout. Требуются Python 3
и Chromium (`CHROMIUM` — путь к исполняемому файлу). В отдельном терминале:

```sh
cd "$sp"
npm ci --ignore-scripts
HUSKY=0 npm run prepare
npm run buildFrontend:e2e
python3 -m http.server 4242 --bind 127.0.0.1 --directory .tmp/angular-dist/browser
```

`prepare` необходим для typia. Из корня проекта, указав тот же путь:

```sh
NODE_TLS_REJECT_UNAUTHORIZED=1 npm run test:e2e -- "$sp"
```

Скрипт использует upstream Playwright helpers, открывает чистый профиль,
создаёт задачу и подзадачу через UI, настраивает E2EE и сравнивает ID, порядок
ids, заголовки, ссылки и `_hideSubTasksMode` с живым NgRx store. Затем нажимает
кнопку сворачивания, сравнивает дельту, создаёт, переименовывает и завершает задачу,
добавляет проект и подзадачу, проверяет schedule, unschedule и plan через upstream
helper. SDK сравнивает ID и названия в списках через stdio. Проверка после закрытия
браузера и нового запуска MCP должна дать `MATCH_COLD_STDIO` с последним seq.
Это браузерный тест, браузер не нужен клиенту. Не использовать чужую службу на
портах 4242/19876. Остановить статический сервер после проверки.

Для регенерации `vendor/reducers.js` после `prepare` в upstream выполнить
`node scripts/reducers.mjs "$sp"` из корня проекта. Проверить diff и повторить E2E.
Обычная сборка использует готовый MIT-фрагмент и не требует upstream.

## Обратный путь в лаборатории

`npm run test:e2e -- "$sp"` также запускает `test/roundtrip.mjs` на loopback.
После seq 12 второй автор использует creators и часы из проверенного checkout.
Сверяются журнал и выбранные поля NgRx после каждого шага. Повторяется запрос
создания проекта и добавления времени; при переименовании тест отбрасывает
разобранный ответ и ищет исходный ID в журнале. Это не сетевой обрыв.
Затем через stdio выполняются три команды заметок и восемь команд задач и времени.
На шагах 27–28 проверяются экземпляр ежедневной серии и сдвиг курсора.
Шаг 29 передаёт неизменяемое действие счётчика v3 и сравнивает его с Web v4.
Отдельный Compose-тест проверяет зашифрованный снимок v1 с настройками misc,
дельту v3 и локальный `REPAIR` v4. HTTP-стенд проверяет все три старые версии.
`ARCHIVE_DB_MATCH 33` сверяет `lastTimeTrackingFlush` в `archive_young` и `archive_old`
через чтение IndexedDB оригинального SP. Действие разрешено только для собственной задачи возрастом 22 дня,
если других объектов и сессий в архивах loopback-лаборатории нет.
Удаляются только собственные тестовые объекты. Контрольные результаты: `MATCH_COLD_STDIO 108`
и `MATCH_COLD_STDIO 117` соответственно, затем `WEB_ROUNDTRIP_OK`. Номер может отличаться
на операцию инициализации меню: её тип и состав проверяет браузерный сценарий.
Этот модуль не входит в пакет и не предоставляет команд записи MCP.

## Повтор от завершения

На запущенном локальном стенде:

```sh
NODE_TLS_REJECT_UNAUTHORIZED=1 npm run test:e2e -- "$sp" --after-completion
```

Для запланированной задачи `create_recurrence` принимает, например,
`{"id":"t","expectedSeq":3,"repeatEvery":2,"repeatFromCompletionDate":true}`.
Вызвать `resume_recurrence` со свежим seq и **ID правила**. По
[контракту формы SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/dialog-edit-task-repeat-cfg/after-completion-form-mapping.ts#L55-L87)
записываются `CUSTOM` и оба флага ожидания. Недели преобразуются в дни, до 365 дней.

Завершить последний экземпляр в SP либо вызвать `complete_task` для листа
с ожиданием. Профиль `--mcp-completion` сравнивает два случая: при плане
D+4 и интервале два дня получается D+2 после переноса даты и D+6 при
`waitForCompletion:true` без переноса. При сбое второй записи сначала
сверить очередь, затем повторить команду с новым seq, если даты не перенесены.
Восстановление разрешено только если последнее событие — завершение этого
экземпляра тем же клиентом. Иначе `CONFLICT`. При одном `waitForCompletion`
наступившая дата проверяется при завершении; если она уже наступила, MCP
вызывает генерацию, а не сдвигает календарь. Для будущей даты вызов явный.
[Локальный эффект](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.effects.ts#L720-L773)
отдельным `TASK_REPEAT_CFG/UPD` ставит `startDate` и `lastTaskCreationDay`
на логический день завершения, не меняя `lastTaskCreation`. Дождаться этого
состояния через `get_recurrence`, затем вызвать `generate_occurrence` с ID
правила, свежим `expectedSeq` и `date` через два календарных дня от новой даты.
Сначала возможен `dryRun:true`. Серия не запускает фоновый планировщик MCP.
Как и [SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/task-repeat-cfg.service.ts#L541-L556),
MCP проверяет активные задачи и оба архива. При несовпадении логического
дня `doneOn` и даты эффекта проверить часовой пояс и начало дня; MCP не
угадывает дату. `skip_occurrence` для этой серии недоступен.

## Календарные границы

`NODE_TLS_REJECT_UNAUTHORIZED=1 npm run test:e2e -- "$sp" --calendar-edges`
проверяет на новом локальном аккаунте две месячные и одну годовую серию.
Даты заданы явно в [сценарии](../../test/domains.mjs); проверяются `startDate`,
курсор, `dueDay`, ID, отсутствие повторной записи и состояние NgRx.
После удаления собственных правил и задач ожидаются `MATCH_COLD_STDIO 57`
и `WEB_ROUNDTRIP_OK`. Генерацию запускает MCP, Web принимает изменения.

## Следующий E2E

Отдельный чистый профиль официального клиента той же ревизии → собственный тестовый
пользователь → создать проект, тег, задачу с подзадачей до первого подключения →
включить E2EE и дождаться snapshot → сравнить проекцию с экспортом по ID, заголовку
и ссылкам → свернуть подзадачи → повторить сравнение после pull и холодного старта.
Сохранить только обезличенные fixtures. Если в журнале встречается другой action,
зафиксировать отказ и исследовать весь набор его reducers перед расширением.
Затем повторить с двумя клиентами, конкурентными правками, compaction и обрывом сети.
