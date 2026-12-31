# Перенос между основным списком проекта и backlog

[English](../../en/research/backlog-transfer.md) · [Документация](../README.md)

Сверено с [SP 20.4.0, `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8).
[`applyBacklog`](../../../src/backlog.ts) обрабатывает три действия через `backlogTypes`.
Это отдельные операции от `Auto Move` и перестановки внутри одного списка.

## Контракт журнала

| [Action creator](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.actions.ts#L268-L311) | Метаданные и `entityId` | `actionPayload` |
|---|---|---|
| `[Project] Move Task from regular to backlog` | `TASK / MOV`, `taskId` | `{taskId, workContextId, afterTaskId}` |
| `[Project] Move Task from backlog to regular` | `TASK / MOV`, `taskId` | `{taskId, workContextId, afterTaskId, src: "BACKLOG", target: "UNDONE" или "DONE"}` |
| `[Project] Move all backlog tasks to regular` | `PROJECT / UPD`, `projectId` | `{projectId}` |

[Захват](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L262-L346)
отделяет `type` и `meta`, формирует `{actionPayload, entityChanges: []}` и
`entityIds: [entityId]`. Сервер [сворачивает один ID](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L695-L706)
и [опускает массив при выдаче](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-download.service.ts#L75-L85).
Если массив есть, он должен точно совпасть с единственным ID из тела.
Даже при массовом переносе ID задач в метаданных нет.

## Порядок и связи

- [Перетаскивание](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task-list/task-list.component.ts#L1060-L1083)
  и [TaskService.move](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task.service.ts#L573-L621)
  задают предшественника в целевом списке. `workContextId` — ID проекта.
  [Reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.reducer.ts#L307-L358)
  исключает ID из исходного списка и вставляет после `afterTaskId`. `null` означает
  начало, кроме возврата в `DONE`: тогда ID ставится в конец **всего** `taskIds`.
  При ненулевом якоре `DONE` не переопределяет позицию.
- Нужен активный проект с двумя непересекающимися списками корневых задач.
  Для одиночного переноса backlog должен быть включён. Задача должна находиться
  в источнике; [повтор поверх снимка](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.reducer.spec.ts#L479-L503)
  допустим только при уже точной позиции в назначении. Самоссылка и отсутствующий
  якорь блокируют чтение: [резервная вставка в конец в SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/work-context/store/work-context-meta.helper.ts#L18-L48)
  не позволяет отличить конкурентное удаление от чужого ID.
- [Массовый reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.reducer.ts#L615-L627)
  устанавливает `taskIds = [...taskIds, ...backlogTaskIds]`, `backlogTaskIds = []`.
  Порядок включает завершённые задачи. Пустой backlog допустим на входе.
  Сам перенос не меняет `isEnableBacklog`. При отключении backlog [локальный effect](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.effects.ts#L61-L72)
  отправляет этот `UPD` **после** отдельного `[Project] Update Project` с
  `isEnableBacklog: false`. Поэтому принимается и выключенный backlog. Поддержка
  предшествующего изменения настроек зависит от отдельной схемы `Update Project`.
- До применения проверяются связи [через `validate`](../../../src/state.ts).
  Полный результат оригинальных reducers сверяется с ожидаемыми двумя списками.
  Дерево задач, членство в секциях, теги, даты, Planner и остальные срезы сохраняются.
  [Прямое перетаскивание между секцией и backlog](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task-list/task-list.component.ts#L432-L445)
  интерфейс SP блокирует.

## Effects и подготовка записи

[Удалённый replay](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/local-actions.token.ts#L9-L38)
не запускает локальные effects. У автора [возврат в `UNDONE`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task-related-model.effects.ts#L90-L135)
порождает отдельный `[Task Shared] updateTask` с `isDone: false`, в `DONE` — с
`isDone: true` только для открытой задачи. Сам `MOV` не переписывает `doneOn`
и `wontDoOn`. [Снятие текущей задачи](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task-internal.effects.ts#L286-L315)
при уходе в backlog локально. [Plugin hook](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/plugin-hooks.effects.ts#L340-L380)
использует `dispatch: false`.

`moveAllBacklogToRegular(state, projectId, expectedTaskIds)` возвращает один `Change`.
Например, для `taskIds: ["r"]`, `backlogTaskIds: ["b", "a"]` нужно передать
`["b", "a"]`; после применения получится `["r", "b", "a"]` и `[]`. Для подготовки
нужен включённый backlog. Пустое подтверждение отклоняется (`INVALID_PARAMS`),
любое расхождение состава или порядка — `CONFLICT`, маркер `SP-TEST-` среди
переносимых задач или их детей — `FORBIDDEN`.

**Граница подтверждения:** список проверяется на свежем локальном состоянии.
В шифруемом теле есть только `projectId`. [Сервер ищет конфликты по типу и ID](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L300-L336),
а [`lastKnownServerSeq`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/sync.service.ts#L274-L296)
не даёт атомарной проверки списка. Конкурентный `TASK / MOV` может изменить состав
до применения `PROJECT / UPD`. Нужны проверка `expectedSeq`, часов, квитанции
и итогового порядка обоих списков. Для переноса только конкретных ID при конкуренции
использовать отдельные `remove_from_backlog` с повторным чтением между записями.

## Проверки

[Синтетические тесты](../../../test/backlog.test.ts) проверяют маршрутизацию, порядок,
повтор, отдельное завершение, неизменность связей и отказы. Дополнительно в Node
собраны в памяти оригинальные action creators и `projectReducer` из указанного SHA.
Для длин обоих списков 0–4 проверены все задачи и позиции в backlog, возврат
в `DONE`/`UNDONE` с `null` и якорями соответствующего статуса, массовый перенос
при обоих значениях флага. Совпали 400 переходов и их повторы. Проверка полного
клиента и обмена через SuperSync в этот локальный прогон не входила.
