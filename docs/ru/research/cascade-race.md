# Удаление после последнего GET: можно ли ограничить каскад?

[English](../../en/research/cascade-race.md) · [Документация](../README.md)

**Гарантии нет ни для листа, ни для подзадачи, ни для корня с детьми.**
В [SP 20.4.0, схема 4][sp] нет штатной дельты удаления задачи, которая при
произвольной конкурентной смене состава ограничена подтверждёнными ID. Сервер проверяет ID,
объявленные автором, а клиент SP при применении заново находит детей.
`CASCADE_CONFLICT` обнаруживает риск уже принятой записи. `moveToArchive` тоже
может убрать из активных задач ребёнка, которого нет в архивной копии.

**Решение для MCP:** без явного подтверждения `SP_EXCLUSIVE_WRITER=true` доступны
предпросмотр и сверка квитанции, но отправка и повтор заблокированы.
[Проверка](../../../test/recovery.test.ts) не даёт серверной гарантии изоляции.

## Что именно нарушается

Пусть `D` — множество ID, подтверждённое на ревизии `N`, `A` и `A′` — активные
ID непосредственно до и после применения удаления **на получателе**.
Нерасширение означает `A \ A′ ⊆ D`. Сравнение только с ревизией `N` пропустит
новую задачу, которая успела появиться и исчезнуть. Даже при выполнении этого
условия отдельно нужны взаимные ссылки, сохранность времени и корректная
обработка более поздних операций. Для архива нужна ещё и копия каждого
перенесённого объекта.

В [MCP](../../../src/commands.ts) `delete_task` для листа формирует `deleteTask`,
для корня с детьми — `deleteTasks` с полным списком подтверждённых ID.
[`batch_delete_tasks`](../../../src/flows.ts) вызывает `delete_task` последовательно,
поэтому окно есть у каждого элемента пакета.

1. Автор A читает `N`, подтверждает `D = {R}` или `{R,C}` и заканчивает последний GET.
2. Автор B на той же базе добавляет `X` под `R`. Сервер записывает `TASK:X / CRT` на `N+1`.
3. A отправляет прежний `DEL`. Его векторные часы не учитывают добавление,
   но ключи `TASK:R` и (для дерева) `TASK:C` не пересекаются с `TASK:X`.
   Сервер записывает `DEL` на `N+2`.
4. Получатель применяет обе строки по порядку. Перед `DEL` связь `R → X`
   взаимна; после `DEL` нет и `X`, хотя `X ∉ D`.

**Существующее свидетельство Compose:** [`membershipAfterPreflight`](../../../test/races.ts#L145-L208)
задерживает передачу реального POST и проверяет порядок обоих ID в зашифрованном
журнале для листа и дерева. [Результаты прогонов](../implementation-progress.md#проверка-окна-между-последним-get-и-post)
и [диагностика](../security.md#гонка-удаления) уже зафиксированы в проекте.
В [`cascadeRace` и `membershipRace`](../../../test/races.ts#L81-L143) другая граница:
изменение известного ребёнка пересекается по ID, а уже видимый на последнем GET
перенос можно остановить локально. Отказ до POST не доказывает атомарность GET + POST.

## Почему сервер допускает такой порядок

- [Контракт `/ops`][http] и [обработчик E2EE][ingress] передают `lastKnownServerSeq`,
  не условие `expectedSeq == lastSeq`. Под [блокировкой строки пользователя][lock]
  проверяется, не старше ли курсор последней замены состояния. Обычная дельта
  `N+1` эту границу не передвигает. Строгое равенство с `repairBaseServerSeq`
  относится к каузальному полному снимку `REPAIR`, а не к `DEL`. Подмена всего
  состояния через импорт или repair не является командой удаления задачи.
- [Ключи конфликта][keys] — объединение `entityId` и `entityIds` в рамках
  одного `entityType` и пользователя. Для [одного][scalar] и [нескольких ID][multi]
  берётся последняя подходящая запись и [сравниваются часы][clocks].
  Зашифрованные `parentId`, `targetTaskId` и `subTaskIds` не участвуют.
  Плоский [серверный replay `DEL`][flat] для снимков [отвергает E2EE][encrypted];
  он не задаёт семантику клиентского удаления.
- [Захват SP][capture] переносит ID из creator, для массива первичным становится
  первый ID. [`addSubTask`][add], [`moveSubTask`][move] и [преобразование в
  подзадачу][convert] объявляют только `X`, хотя меняют и родителя.
  [`deleteTask` и `deleteTasks`][del] объявляют соответственно цель и `taskIds`.
  Перечисление известных детей защищает от прямой конкурирующей правки такого
  ID, но не резервирует отношение «все дети R». Новый ID заранее неизвестен.
  Даже весь снимок не охватывает будущих ID, а [лимит массива][limit] — 1000.
  Добавить `P` в `TASK.entityIds` значило бы объявить `TASK:P`, не `PROJECT:P`.
- [Клиентский поиск конфликтов][client-conflicts] также начинается с объявленных
  ключей. [Сужение частично отклонённого bulk][narrow] и [восстановление при
  победе родителя][recover] требуют соответствующего конфликта. Его может не быть.
  Список ID ограничивает проверку конфликта, **не** работу reducer.

После любого конечного числа проверок A не различает два случая:
без записи B и с записью B сразу после последней проверки. Во втором
случае тот же POST допустим, а эффект шире. Повторный GET, задержка, локальная
блокировка, `requestId`, проверка квитанции и более точный `dryRun` не различают
эти случаи до отправки. Отвязка детей, перенос в отдельный проект, удаление
«снизу вверх» или предварительная правка родителя не закрывают последнее окно.
В одном HTTP-пакете [результаты даются по операциям][per-op]: отказ защитной
правки не является условием отказа последующего удаления.

## Что удаляет оригинальный клиент

| Действие | Фактический набор удаляемых активных задач |
|---|---|
| [`deleteTask({task})`][one] | `task.id` ∪ `task.subTaskIds` **из тела** ∪ все текущие задачи с `parentId == task.id`. Пустые `subTasks` и `subTaskIds` не запрещают поиск по `parentId`. |
| [`deleteTasks({taskIds})`][many] | `taskIds` ∪ текущие прямые `subTaskIds` **каждого** переданного ID. Один ID в массиве тоже расширяется. Это один проход по перечисленным целям, не рекурсия по найденным детям. |
| [`moveToArchive({tasks})`][archive-reducer] | `deleteTaskHelper` для каждой переданной задачи. [Тип `UPD`][archive-creator] и [объявление известных детей][archive-ids] не ограничивают поиск. |

У одиночного удаления неожиданный ребёнок вызывает `devError`. В [генераторе
MCP](../../../scripts/reducers.mjs#L112-L121) это исключение `REDUCER`, в
[production SP][dev-error] — запись диагностики и продолжение удаления.
[Предварительный проход bulk replay][prescan] учитывает каскады для фильтрации
[LWW-обновлений][bulk]; он не накладывает на reducer лимит по `entityIds`.
[`hadSiblings`][single-crud] и `parentIdsKeepingSubTasks` управляют
[переносом времени и оценки последнего ребёнка][times], а не составом каскада.
Поле `tasks` массового удаления [убирается перед отправкой][strip].

### Почему подзадача не является безопасным исключением

Если `C` **остаётся** подзадачей в корректном [двухуровневом дереве][levels],
у неё нет собственных детей, и `deleteTasks([C])` не расширится. Это условие
на момент применения, а не свойство снимка при подтверждении. Обычный
`convertToMainTask(C)` объявляет `TASK:C` и конфликтует с конкурентным
`DEL C`. Но [API плагина][plugin-types] допускает следующий запрос при `R → C`
в проекте `P`:

```json
{
  "projectId": "P",
  "operations": [
    { "type": "update", "taskId": "C", "updates": { "parentId": null } },
    { "type": "create", "tempId": "temp-x", "data": { "title": "X", "parentId": "C" } }
  ]
}
```

[Bridge][bridge] подставляет карту `temp-x → X` и время. Это одно
[`batchUpdateForProject`, `PROJECT:P / BATCH`][batch], без ключа `TASK:C`.
Reducer [отвязывает C от R][promotion], [привязывает X к C][creation] и
[пересобирает корни проекта][roots]. Теперь корни `R,C`, семья `C → X`;
третьего уровня нет. Старые `deleteTask(C)`, `deleteTasks([C])` и даже
`deleteTasks([R,C])` удаляют X. Запрет такой [перепривязки в MCP](project-batch.md)
не мешает оригинальному клиенту её записать.

## Проверка на исходниках зафиксированного SHA

Синтетические задачи одного проекта, без тегов, с нулевым временем. В Node
через esbuild (`write:false`) собраны оригинальные creators, `validateOperationPayload`,
`bulkApplyOperations`, `convertOpToAction`, [цепочка профильных meta-reducers][registry]
и reducers задач, проектов, тегов, секций и Planner. Использован оригинальный
`devError` с `environment.prod`, вывод логов и платформенные зависимости заглушены.
Операции схемы 4 прошли JSON-сериализацию и проверку payload. Для 16 вариантов
прямого порядка проверены непересечение объявленных ключей, промежуточные
связи и итог при **раздельном и совместном** применении. Ошибок в сборщике
отказов bulk replay не было.

| Исходное состояние | Сначала B | Затем устаревшее действие A | Наблюдение в store |
|---|---|---|---|
| Лист `R` | Добавить `X` под `R` | `deleteTask(R)` или `deleteTasks([R])` | Исчезли `R,X` в обоих вариантах |
| `R → C` | Добавить `X` или [перенести][move-reducer] его из `S` под `R` | `deleteTasks([R,C])` | Исчез и `X`, в том числе ранее существовавший |
| Корни `R,X` | [Сделать X подзадачей R][convert-reducer] | `deleteTask(R)` | Исчез и `X` |
| `R → C` | Описанный выше `PROJECT:P / BATCH` | Каждый из трёх вариантов удаления с `C` | Исчез и `X` |
| Лист `R` | Добавить `X` под `R` | `batchUpdateForProject` с `delete R` | Исчез и `X` |
| Завершённый `R` | В `PROJECT:P / BATCH` создать `X` под `R` | `moveToArchive` со снимком `R` | `X` исчез; `flattenTasks` для архива дал только `[R]` |
| `R → C`, корень `S` | Перенести `C` к `S` обычным `moveSubTask` | `deleteTask(R)` со старым `subTaskIds:[C]` | `C` удалён, в `S.subTaskIds` остался `C` |
| `R → C`, корень `S` | Перепривязать `C` к `S` через `PROJECT:P / BATCH` | `deleteTask(C)` / `deleteTasks([R,C])` | Одиночный оставил в `S` ссылку на отсутствующий `C`; bulk очистил `S`, но удалил уже перемещённый `C` |
| `R → C` | Обычные `convertToMainTask(C)`, затем `addSubTask(X,C)` | Проектный пакет `delete C`, также с предварительным `update C {subTaskIds:[]}` внутри пакета | В обоих случаях исчез и `X` |
| Лист `R` проекта `P` | Добавить `X` под `R` | `deleteProject(P)` с `allTaskIds:[R]` | Список расширен до `[R,X]`, удалены проект и обе задачи |

**Обратный порядок** проверен одним пакетом: после обоих вариантов удаления
листа `addSubTask(X,R)` [возвращает прежнее состояние][add-reducer], `X`
не создаётся. При отсутствующей цели `moveSubTask` [игнорируется][move-reducer]
(по коду). Это другая потеря намерения, не расширение самого `DEL`.
Опыты проверяют клиентский replay, не весь sync с разрешением конфликтов,
IndexedDB или UI. Новый серверный, Web или облачный прогон не проводился.

## Почему альтернативы не дают гарантии

- **Tombstone.** [Тип `EntityChange`][change] и [валидатор][tombstone] допускают
  минимальный `changes` для `DEL`. Но [захват][extract] здесь создаёт
  `entityChanges: []`, а [конвертер][converter] передаёт reducer исходный
  `actionPayload` с типом действия. [Сбор удалённых ID][deleted-ids] помогает
  при восстановлении, не исполняет удаление. В [наборе действий][actions] нет
  команды «удалить строго эти ID» или синхронизируемого флага мягкого удаления
  задачи. [Метки iCal][ical] относятся к повторному импорту событий. Пустое
  тело, выдуманное поле или фиктивная цель не заменяют штатный creator.
- **Архив и корзина.** [Удалённый обработчик][archive-handler] передаёт в
  [запись `archiveYoung`][archive-write] только [развёрнутые снимки из тела][flatten],
  не результат поиска детей в store. Попутно переносится историческое время.
  Обычные `deleteTask(s)` [не вызывают архивный обработчик][archive-actions];
  [внутреннее удаление из архивов][archive-local] не является отдельной
  сетевой командой. «Недавно удалённые» — [локальная попытка сохранения][trash]
  по состоянию [до всего пакета][trash-snapshot]: созданного внутри пакета `X`
  там может не быть. Undo, restore и последующая компенсация не гарантируют
  ни исходной копии, ни отсутствия уже наблюдаемого удаления.
- **Проектный пакет.** [`delete` читает текущие `subTaskIds`][batch-delete]
  до применения накопленных обновлений. Затем [общая очистка][orphans] может
  удалить сирот и их потомков. При выборе `PROJECT:P` как ключа удаления
  обычные `TASK:C` и `TASK:X` уже не пересекаются с ним.
- **Удалить контейнер.** Хотя [task reducer][project-tasks] принимает
  `allTaskIds`, [до него][project-meta] список [расширяется][enrich] активными
  корнями, backlog и их детьми. Удаляются также [проект, время, правила][project]
  и [архивные данные][project-archive]. Удаление тега [может захватить сирот
  с текущими детьми][tag]. Это не эквивалент удаления выбранных задач.

## Предлагаемая граница записи и проверка исправления

1. **При произвольных авторах — отказ до записи.** На входе в
   [команды](../../../src/commands.ts) и [массовый сценарий](../../../src/flows.ts)
   отклонять исполнение `delete_task`, `batch_delete_tasks`, `archive_task`
   с `UNSUPPORTED` до создания очереди и до первого элемента пакета. Оставить
   `dryRun` как оценку на данной ревизии. Удаление отдельной подзадачи уже
   [исключено](../../../src/hierarchy.ts#L12-L23); не открывать его как обход.
   `SP_ALLOW_DESTRUCTIVE_OPERATIONS` даёт право, не эксклюзивность. Даже
   пустой список `sessionDays` не исключает изменения состава дерева.
2. **Единая проверка в [Write Engine](../../../src/client.ts).** Проверять сами
   действия `deleteTask`, `deleteTasks`, `moveToArchive` перед `prepare`/сохранением
   и в `transmit` до POST. Одного скрытия в `tools/list` мало. Повтор команды,
   `sync_push` и `sync_now` с ID идут через `pending().resume`. Для старых
   записей оставить сверку чтением по исходному ID, автору, метаданным, часам,
   шифртексту и результату на позиции операции. При неопределённости сохранить
   зашифрованную очередь, не переотправлять и не менять часы. Отдельно проверять
   права на сверку и снятие подтверждённой записи.
3. **После возможного POST** сохранить строгий [replay MCP](../../../src/state.ts#L444-L525).
   `CASCADE_CONFLICT` при удалении или `moveToArchive` означает, что часы
   операции не покрывают предыдущие изменения данных. Это не доказательство
   конкретной потери. `serverSeq` — позиция операции, `operationId` — только
   для точного совпадения с очередью. Неподдержанный предшествующий `BATCH`
   может остановить replay раньше, ещё до проверки каскада.
   Остановить запись, сохранить независимые копии до дальнейшего sync, сверить
   журнал, обе стороны связей, время и архивы. Не пропускать строку, не делать
   автоматический restore или reset.
4. **Практическая альтернатива** — явно выбранное `complete_task`, если цель
   именно завершение. Это изменение статуса, не удаление и не защита от
   последующей автоархивации. Для настоящего удаления при внешней координации
   сначала синхронизировать все устройства и опустошить их очереди, остановить
   прочих авторов, включая плагины и фоновые процессы, заново проверить дерево,
   выполнить и сверить операцию, дать остальным получить результат до возобновления
   правок. Недоступное устройство с отложенными записями исключает это допущение.
   Это эксплуатационное условие, которое MCP не может установить по списку устройств.
5. **Критерий допуска.** Для отказного режима проверить ноль POST и новых
   записей очереди, в том числе при прямом вызове, повторе, рестарте и разрешённых
   destructive operations. Для пересмотра ограничения нужен подтверждённый
   upstream-контракт: атомарный отказ при смене базы либо ограниченное самим
   получателем удаление с определённой судьбой оставшихся детей. Отдельно нужна
   семантика поздних привязок: проверка курсора только на `DEL` не решает
   `DEL → CRT`. Повторить оба порядка в Compose с независимым SP, раздельный
   и совместный replay, потерю ответа и холодный старт. Сверять `A \ A′`,
   сохранность `X`, проект и backlog, родителей, теги, секции, время и оба
   архива. До этого подтверждённая доставка не снимает блокер целостности.

[sp]: https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8
[http]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/shared-schema/src/supersync-http-contract.ts#L56-L104
[limit]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/shared-schema/src/supersync-http-constants.ts#L5-L19
[ingress]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/sync.routes.ops-handler.ts#L93-L135
[lock]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/sync.service.ts#L218-L316
[keys]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L647-L661
[scalar]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L329-L456
[multi]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L160-L215
[clocks]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L217-L291
[flat]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/op-replay.ts#L295-L312
[encrypted]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/op-replay.ts#L155-L162
[per-op]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/sync.service.ts#L383-L425
[capture]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L297-L349
[add]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.actions.ts#L152-L173
[move]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.actions.ts#L69-L85
[convert]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L117-L148
[del]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L150-L198
[client-conflicts]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/conflict-detection.service.ts#L65-L103
[narrow]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/conflict-bulk-preservation.service.ts#L50-L118
[recover]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/conflict-resolution.service.ts#L524-L585
[one]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.util.ts#L319-L387
[many]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-crud.reducer.ts#L484-L568
[archive-reducer]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.ts#L645-L653
[archive-creator]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L200-L215
[archive-ids]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L46-L86
[dev-error]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/dev-error.ts#L12-L24
[prescan]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/bulk-archive-filter.util.ts#L327-L385
[bulk]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/bulk-hydration.meta-reducer.ts#L180-L252
[single-crud]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-crud.reducer.ts#L452-L482
[times]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.util.ts#L389-L427
[strip]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/operation-log-upload.service.ts#L805-L816
[levels]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/ARCHITECTURE-DECISIONS.md#L610-L630
[plugin-types]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/plugin-api/src/types.ts#L1106-L1150
[bridge]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/plugin-bridge.service.ts#L1297-L1345
[batch]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L557-L572
[promotion]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-batch-update.reducer.ts#L206-L259
[creation]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-batch-update.reducer.ts#L137-L176
[roots]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/validate-and-fix-data-consistency-after-batch-update.ts#L92-L121
[registry]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/meta-reducer-registry.ts#L114-L166
[move-reducer]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.ts#L402-L471
[convert-reducer]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-crud.reducer.ts#L317-L390
[add-reducer]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.ts#L512-L568
[change]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/sync-core/src/operation.types.ts#L189-L212
[tombstone]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/validation/validate-operation-payload.ts#L506-L517
[extract]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-capture.service.ts#L239-L262
[converter]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/operation-converter.util.ts#L278-L308
[deleted-ids]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/collect-deleted-ids.util.ts#L9-L38
[actions]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/core/action-types.enum.ts#L47-L77
[ical]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task.model.ts#L268-L278
[archive-handler]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L242-L264
[archive-write]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/archive.service.ts#L310-L377
[flatten]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.selectors.ts#L60-L77
[archive-actions]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L53-L67
[archive-local]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/task-archive.service.ts#L254-L298
[trash]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/recently-deleted/recently-deleted.service.ts#L30-L40
[trash-snapshot]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/recently-deleted/recently-deleted.service.ts#L228-L261
[batch-delete]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-batch-update.reducer.ts#L262-L329
[orphans]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/validate-and-fix-data-consistency-after-batch-update.ts#L280-L334
[project-tasks]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.ts#L212-L220
[project-meta]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/section-shared.reducer.ts#L661-L683
[enrich]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-helpers.ts#L438-L470
[project]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/project-shared.reducer.ts#L193-L236
[project-archive]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L418-L433
[tag]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/tag-shared.reducer.ts#L103-L165
