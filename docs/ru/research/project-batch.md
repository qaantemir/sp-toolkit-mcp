# Входящий `[Task Shared] batchUpdateForProject`

[English](../../en/research/project-batch.md) · [Документация](../README.md)

Частичный replay в [`src/project-batch.ts`](../../../src/project-batch.ts). Сверено с
[SP 20.4.0, `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8),
схема 4. **Даже правка текста может переставить задачи проекта**: без `reorder`
SP берёт порядок перечисления `task.entities`, а не `task.ids` или `project.taskIds`.

## Контракт журнала

[Creator](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L557-L572)
задаёт `isPersistent: true`, `PROJECT / BATCH`, `entityId = projectId`. Список задач
не входит в метаданные. [Захват](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L262-L346)
снимает `type` и `meta`, добавляет `entityIds: [projectId]` и
[`entityChanges: []`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-capture.service.ts#L239-L262).
Сервер [сворачивает один ID](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L695-L706)
и [опускает массив при выдаче](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-download.service.ts#L75-L85).
Обработчик сверяет оба поля с расшифрованным `projectId`. Пример тела:

```json
{
  "actionPayload": {
    "projectId": "p",
    "operations": [
      { "type": "create", "tempId": "temp-1", "data": { "title": "New" } },
      { "type": "update", "taskId": "a", "updates": { "notes": "" } },
      { "type": "reorder", "taskIds": ["temp-1", "a"] }
    ],
    "createdTaskIds": { "temp-1": "b" },
    "createdTaskTimestamp": 1752124200000
  },
  "entityChanges": []
}
```

Для проекта с единственным корнем `a` получится порядок `["b", "a"]`.
[Plugin bridge](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/plugin-bridge.service.ts#L1302-L1359)
заранее формирует карту ID и время, затем отправляет отдельные действия по
[50 строк](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/core/operation-log.const.ts#L173-L179).
Карта общая для всех частей. MCP принимает только самодостаточную часть из 1–50
строк с точной картой её `create` (без `create` — `{}`). Атомарности между частями нет.

## Границы и проверка результата

Нужны активный проект с обоими списками и пустым `backlogTaskIds`, корректные
индексы и связи, полные порядки тегов без отсутствующих задач, включая TODAY.
Перед вызовом [meta-reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-batch-update.reducer.ts#L40-L370)
проверяются все строки [формата плагина](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/plugin-api/src/types.ts#L1106-L1157):

- `update` — одна непустая правка на существующую активную задачу этого проекта:
  непустой после `trim` заголовок, строка `notes`, неотрицательная целая `timeEstimate`
  только у корня без детей. Текст сохраняется буквально. `modified` не меняется.
- `create` — открытая задача с заголовком, необязательными `notes`, `timeEstimate`,
  `isDone: false`. Нужны оба архива для исключения коллизий, уникальные пары
  `temp-…` или `temp_…` → постоянный ID и положительный целый `createdTaskTimestamp`.
  Без них SP может вызвать `nanoid()` или `Date.now()`. Создаваемые корни идут
  до детей; `parentId` ребёнка — временный ID уже созданного в этом действии корня.
  У новой семьи оценки нулевые: пакет не пересчитывает сумму оценок. Проверяются
  обе стороны связи, порядок детей, [дефолты](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task.model.ts#L244-L256)
  и время создания из тела, а не `op.timestamp`.
- `reorder` — не более одного, полная перестановка всех итоговых корней после
  подстановки временных ID. Локальный предел — 1000 ID. Отсутствие `reorder`
  допустимо. Перепривязка, удаление, смена `isDone`, правки `subTaskIds`,
  неизвестные поля и ссылки блокируют весь переход.

[Проверка консистентности SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/validate-and-fix-data-consistency-after-batch-update.ts#L56-L355)
обходит **все** задачи и теги, может править родителей и удалять сирот в других
проектах. MCP независимо вычисляет полные `tasks` и `projects`, запускает
оригинальные reducers на копии и сверяет весь корень, включая `tag`, `section`,
Planner, архивы и неизвестные поля. Любое лишнее изменение, пропуск или исключение
даёт `REDUCER` без выдачи частичного состояния. Итоговые связи проверяются повторно.

[Конвертер](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/operation-converter.util.ts#L403-L416)
восстанавливает `meta.isRemote: true`. [Локальные effects](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/local-actions.token.ts#L12-L38)
не получают отдельных действий удалённого пакета. В [архивном обработчике](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/apply/archive-operation-handler.service.ts#L53-L67)
этого события нет. [Секции](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/section-shared.reducer.ts#L377-L390)
не обрабатывают `delete` внутри пакета как одиночное удаление. Для удаления и
смены статуса использовать отдельные штатные действия SP.

## Локальные свидетельства

- [`test/project-batch.test.ts`](../../../test/project-batch.test.ts): 10 тестов,
  включая смешанное действие через `apply`, границу 50, отказы и подмену результата.
- В Node через esbuild без записи файлов собраны из checkout `TaskSharedActions`,
  `convertOpToAction`, `sectionSharedMetaReducer`, `taskBatchUpdateMetaReducer`
  и reducers задач, проектов, тегов, секций и Planner. В 160 синтетических
  случаях полное состояние совпало: 1–5 корней, правка каждого корня и ребёнка,
  с новой семьёй и без неё, с явной перестановкой и без неё, обе формы `entityIds`.
- Шесть прямых проб `vendor/reducers.js` подтвердили причины отказов: `update`
  дублирует backlog в основном списке; частичный `reorder` отбрасывает чужой ID
  и дописывает пропущенные; неизвестная цель не отменяет предыдущую правку;
  `isDone: true` не ставит `doneOn`; после `delete` ID остаётся в секции проекта;
  при правке текста из TODAY удаляется посторонний устаревший ID.

Проверены reducers. Для подтверждения обмена с независимым клиентом ещё нужны
журнал от плагина SP, сверка после холодного старта и конкурирующие правки.
