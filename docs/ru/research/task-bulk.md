# Входящие массовые правки задач и старые действия тегов

[English](../../en/research/task-bulk.md) · [Документация](../README.md)

Сверено с чистым checkout [SP 20.4.0, `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8).
Обработчик — [`src/task-bulk.ts`](../../../src/task-bulk.ts), только replay.

## Формат журнала

Все четыре действия — `UPD`, даже при `meta.isBulk: true`. [Захват](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L297-L346)
сохраняет `entityId = entityIds[0]`, `actionPayload` без `meta` и `type`,
[`entityChanges: []`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-capture.service.ts#L239-L262).
Список ID сверяется с расшифрованным телом целиком и по порядку. Допустимо отсутствие
`entityIds` только для одного ID: сервер [сворачивает такой список](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L695-L706)
и [не возвращает пустой](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-download.service.ts#L76-L86).
Пустые пакеты, дубли, неизвестные поля, неполные ссылки и более 1000 ID отклоняются.

| Action creator | Сущность и ID | `actionPayload` |
|---|---|---|
| [`[Task Shared] updateTasks`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L438-L449) | `TASK`, ID строк | `{tasks: [{id, changes}, …]}` |
| [`[Task] Update multiple Tasks (simple)`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.actions.ts#L27-L39) | `TASK`, ID строк | `{taskUpdates: [{id, changes}, …], isIgnoreShortSyntax?: boolean}` |
| [`[Task Shared] addTagToTask`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L521-L530) | `TASK`, **`[taskId, tagId]`** | `{taskId, tagId}` |
| [`[Task Shared] removeTagsForAllTasks`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L532-L541) | `TAG`, ID тегов | `{tagIdsToRemove: […]}` |

`[Task] Update Tasks` в этой ревизии нет, [список псевдонимов пуст](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/operation-converter.util.ts#L55-L67).
`[Task] Remove Tags from all Tasks` — отдельное неперсистентное действие.

## Задачи и архив

- Оба [активных reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.ts#L379-L400)
  вызывают `taskAdapter.updateMany`, без одиночного CRUD и автоматического `modified`.
  Принимаются непустые изменения `title`, `notes`, `priority` (1–3 или `null`),
  `modified`, перестановка обычных `tagIds` без изменения состава. Для задач
  без родителя и детей — `timeEstimate`, `isDone: true` вместе с числовым `doneOn`.
  [Конвертер](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/operation-converter.util.ts#L151-L197)
  подставляет время только в `updateTask`. Повторное открытие, перенос проекта,
  связи дерева, изменение затраченного времени и произвольная очистка полей исключены.
- [Сдвиг границы дня](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/config/store/global-config.effects.ts#L181-L223)
  даёт отдельный `updateTasks` с `dueDay`. Принимается дата ISO без установленного
  времени и напоминания. При смене даты требуются `planner.days` и отсутствие
  карточки на другом дне. Списки Planner и TODAY остаются исходными.
- Только `updateTasks` входит в [список архивных effects](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L53-L67)
  из этих четырёх. [Remote handler](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L313-L346)
  находит архивные ID, [сервис](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/task-archive.service.ts#L356-L405)
  последовательно применяет `updateTask` внутри каждого архива. Нужны оба
  архива при обращении к архивному ID. Допустим смешанный пакет. Для архива:
  `title`, `notes`, `priority`, обычные `tagIds` (включая замену состава),
  `timeEstimate` у одиночной задачи. Пример источника — [правка экземпляров серии](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.effects.ts#L841-L879).
  Архивный [изолированный store](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/archive/task-archive.service.ts#L57-L67)
  не содержит обычных тегов и проектов. [CRUD](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-crud.reducer.ts#L885-L997)
  может отбросить `projectId` и всегда ставит локальный `modified`. Проверяется
  попадание метки в интервал вызова и точное равенство всех остальных полей.
  Пакеты с неизвестной целью не применяются частично.

## Почему нельзя дописать обратные ссылки

Старый [addTagToTask](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.ts#L627-L641)
добавляет тег в конец `task.tagIds` без дубля. [Снятие тегов](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/tag-shared.reducer.ts#L330-L362)
только фильтрует `tagIds` всех активных задач, включая детей и backlog.
Это **не удаление тегов**: архивы, правила, провайдеры, сессии и `tag.taskIds`
не меняются. [Issue effect](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/issue/two-way-sync/issue-two-way-sync.effects.ts#L245-L295)
слушает `LOCAL_ACTIONS`. В текущем [генераторе](../../../scripts/reducers.mjs)
нет `tagSharedMetaReducer`; вместо тихого no-op модуль передаёт
[его строки](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/tag-shared.reducer.ts#L107-L140)
в тот же `taskAdapter.updateMany` через vendor simple reducer. Это локальный
шаг replay, без создания записи в журнале. Системные и отсутствующие теги,
отсутствие `taskIds` или неизвестный ID в порядке целевого тега блокируют шаг.

В SP `task.tagIds` определяет членство, а `tag.taskIds` — сохранённый порядок.
[Селектор](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.reducer.ts#L75-L156)
отбрасывает устаревшие позиции, добавляет отсутствующие в конце и скрывает ребёнка
под отмеченным родителем. Это вычисление для отображения. Запись результата
обратно в состояние меняла бы порядок при последующих действиях.

**Граница интеграции:** `applyTaskBulk` возвращает точное промежуточное состояние.
В [MCP](../../../src/state.ts) `validate` строже, чем [проверка SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/validation/is-related-model-data-valid.ts#L362-L393).
Публикация через [pull](../../../src/client.ts) с оставшейся асимметрией блокируется
`REFERENCE`; проверка выполняется и перед следующим массовым обновлением задач.
Последующие действия тегов могут восстановить взаимность до проверки. Для
полноценной поддержки асимметричного порядка нужно отдельно согласовать
валидацию, `get_tasks_by_tag`, сортировку и проверки записи с селектором SP.
Текущий [клиент меняет теги через `updateTask`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task.service.ts#L547-L563).

## Подключение и свидетельства

`applyTaskBulk` подключён в `src/state.ts` до общего разбора; `validate` проверяет
взаимность связей перед публикацией. `task-bulk` включён в `scripts/catalog.mjs`. Не считать
эти операции коммутативными правками одного поля: [ограничение конфликтов у SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/testing/integration/unsupported-multi-entity-conflict.integration.spec.ts#L228-L256).

[Vitest](../../../test/task-bulk.test.ts): 13 проверок, включая полные снимки,
отказы при подмене метаданных, частичном применении и посторонних изменениях.
Дополнительно в Node собраны в памяти оригинальные creators, `taskReducer`,
`tagReducer`, `taskSharedCrudMetaReducer` и `tagSharedMetaReducer` из checkout.
При фиксированных часах `deepStrictEqual` совпал в пяти синтетических случаях:
оба bulk, добавление, снятие, смешанный `updateTasks` (одна активная строка,
две young и одна old). Для исходного порядка `[a]` добавление `b` оставило
`[a]` в store, селектор вернул `[a,b]`; снятие с исходной задачи — `[a]` и `[]`.
Это проверка reducers, не E2E: для подтверждения нужны независимый SP,
сверка журнала, сырых списков, видимого порядка и обоих архивов после перезапуска.
