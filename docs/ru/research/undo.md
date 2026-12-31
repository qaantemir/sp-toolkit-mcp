# Входящая отмена удаления задачи

[English](../../en/research/undo.md) · [Документация](../README.md)

[`applyUndo`](../../../src/undo.ts) · [тесты](../../../test/undo.test.ts) · сверено с чистым
checkout [SP 20.4.0, `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8).
Это кнопка Undo из [уведомления об удалении](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task-ui.effects.ts#L134-L161).
Восстановление из корзины использует другой [creator `restoreTask`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/recently-deleted/recently-deleted.service.ts#L118-L133).

## Контракт журнала

- [Creator](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L265-L287):
  `[Task Shared] restoreDeletedTask`, `isPersistent: true`, `TASK`, **`UPD`**,
  `entityId = task.id` даже для дерева. [Запись](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L264-L346)
  добавляет `entityIds: [task.id]`. Сервер [сворачивает](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L695-L706)
  такой список и [опускает его при скачивании](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-download.service.ts#L76-L86).
  Другие ID, пустой массив, дубли или перечисление детей отклоняются.
- Расшифрованное тело — `{actionPayload, entityChanges: []}`. [Extractor](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-capture.service.ts#L239-L262)
  не строит отдельные дельты; [upload](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/operation-log-upload.service.ts#L805-L844)
  сохраняет снимки. [Конвертер](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/operation-converter.util.ts#L403-L430)
  возвращает `type` и `meta.isRemote: true`. Внутри `actionPayload` их нет.
- [Захват перед локальным `deleteTask`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/undo-task-delete.meta-reducer.ts#L71-L200)
  сохраняет `task`, `deletedTaskEntities`, `tagTaskIdMap` и ровно один контекст:
  `projectContext` с обоими списками проекта либо `parentContext` с порядком детей.
  [Детей берут из store](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/util/with-stored-sub-tasks.ts#L4-L18),
  поскольку UI может показывать не всех. У листа возможен сырой `task` без `subTasks`.
  Словарь должен содержать только эту семью; проверяются ключи, порядок `subTaskIds`
  относительно `subTasks`, общность проекта, родитель и полное равенство копий.
  У корня в словаре допустим также [обычный `Task` без вложенного списка](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-crud.reducer.spec.ts#L3945-L3979).

## Результат и эффекты

[CRUD meta-reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-crud.reducer.ts#L624-L788)
добавляет сущности в порядке ключей словаря. Каждый верхнеуровневый объект получает
локальный `modified = Date.now()`; вложенные копии сохраняют старые метки.
Проверяем попадание каждой новой метки в интервал вызова и точное равенство
**всего** результата NgRx ожидаемому состоянию, включая посторонние срезы.

- У проекта меняется один список — `taskIds` либо `backlogTaskIds`. Вставка идёт
  по числовому индексу из снимка, максимум в конец текущего списка. Последующие
  добавления и перестановки сохраняются. То же правило действует для детей
  и каждого тега, куда попадают только присутствовавшие там ID из словаря.
  [TODAY](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/tag.const.ts#L9-L21)
  задаёт порядок и не входит в `task.tagIds`. [Planner сохраняет позиции для Undo](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/planner/store/planner.reducer.ts#L75-L85);
  оставшаяся позиция должна соответствовать `dueDay`. Удалённое [членство в секции](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/section-shared.reducer.ts#L387-L447)
  не восстанавливается. [Архивного обработчика](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L53-L67) у Undo нет.
- При возврате отдельного ребёнка [оценка родителя](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/util/sum-sub-task-time-left.ts#L3-L18)
  равна сумме положительных остатков незавершённых детей. Поскольку состав только растёт,
  [перенос времени](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.util.ts#L82-L153)
  даёт за день максимум сохранённого времени и новой суммы детей, без нулевых дней.
  Это исключает двойной учёт времени последнего удалённого ребёнка.
- Для [ICAL](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L26-L33)
  из [списка отклонённых событий](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-crud.reducer.ts#L392-L450)
  удаляются только пары `issueProviderId`/`issueId` восстановленных задач, включая детей.
  При удалении последнего события исчезает ключ провайдера.
- Через [LOCAL_ACTIONS](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/local-actions.token.ts#L31-L64)
  работают [баннер календаря](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/calendar-integration/store/calendar-integration.effects.ts#L288-L308),
  [отмена отложенного удаления issue](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/issue/two-way-sync/issue-two-way-sync.effects.ts#L454-L485)
  и [обновление шаблона повторяющегося родителя](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.effects.ts#L539-L621).
  Изменение правила — отдельная операция. [Корзина](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/recently-deleted/recently-deleted.service.ts#L31-L98)
  и [накопитель времени](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task-time-sync.service.ts#L135-L150)
  локальны. Replay не инициирует эти эффекты.

## Границы и проверка

Принимается дерево до двух уровней и до 1000 сущностей (локальный предел).
Нужны оба архива для исключения коллизий. Блокируются повторное добавление
активного ID, неполные связи, отсутствующие проект, родитель или тег, дубли,
несогласованное время и неизвестные поля задачи. Поддержана связь с ICAL;
прочие issue и `nestedUnderId` вне схемы. Для повторяющегося корня требуется
[детерминированный ID](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/get-repeatable-task-id.util.ts#L58-L82),
действующая ссылка на правило, отсутствие исключения и другой задачи того же
дня серии. Перенос `dueDay` не меняет исходный день. Курсор не сдвигается.
Отсутствие истории до снимка не позволяет доказать факт исходного удаления.
В полном журнале предшествующий `deleteTask` должен отдельно пройти [свой обработчик](../../../src/state.ts).

`node_modules/.bin/vitest run --no-cache test/undo.test.ts` — 12/12.
Дополнительно в Node собраны в памяти исходники SP с параметрами
[генератора](../../../scripts/reducers.mjs), `write: false`, `undoTaskDeleteMetaReducer`,
оригинальными creators и `convertOpToAction`. После настоящего `deleteTask` взят
`getLastDeletePayload()`, вызван `restoreDeletedTask`, тело прошло JSON round-trip.
При фиксированных часах `deepStrictEqual` всех срезов SP и MCP совпал в 7/7 случаях:
сырой лист, backlog, дерево с поздним добавлением, единственный ребёнок после
дополнительного учёта времени, ребёнок с соседом, ICAL, экземпляр серии.
Проверка ограничена reducers в памяти; независимый клиент и передача через SuperSync
для этого действия не проверены.
