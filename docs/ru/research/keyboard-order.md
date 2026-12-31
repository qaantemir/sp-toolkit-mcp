# Входящая клавиатурная сортировка · SP 20.4.0

[English](../../en/research/keyboard-order.md) · [Документация](../README.md)

Сверено с `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`. [Захват операции](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L297-L346):
`MOV`, `entityId` и, если передан, `entityIds: [entityId]`; `actionPayload`
без `type` и `meta`, `entityChanges: []`.

| Действия | Метаданные и payload | Изменение |
|---|---|---|
| [`[Task] Move up/down/to top/to bottom`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.actions.ts#L87-L137) | `TASK`, ID ребёнка; `{id, parentId}` | [Только `parent.subTaskIds`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.ts#L473-L487), включая завершённых детей. |
| [`[WorkContextMeta] Move Task Up/Down/To Top/To Bottom in Today`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/work-context/store/work-context-meta.actions.ts#L34-L108) | `PROJECT` или `TAG`, ID контекста; `{taskId, workContextType, workContextId, doneTaskIds}` | `taskIds` [проекта](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/store/project.reducer.ts#L360-L434) либо [тега](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.reducer.ts#L261-L343), включая виртуальный `TODAY`, и [секции этого контекста](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/section-shared.reducer.ts#L592-L647), если задача в ней. |

[TaskService](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/task.service.ts#L631-L799)
пишет в `doneTaskIds` **незавершённые** задачи в порядке контекста.
Для Up/Down возможна [выборка видимых строк](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/util/get-ids-shown-with-row.ts).
Отдельный источник — [Planner, колонка Today](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/planner/planner-task/planner-task.component.ts#L673-L722):
там список всех строк без времени может включать завершённые. Привязка `TODAY`
проверяется по [дате задачи](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/work-context/store/work-context.selectors.ts#L42-L121)
и времени операции с учётом границы дня, в TZ процесса. Вызов без `timestamp`
использует день перемещаемой задачи. `planner.days` и `backlogTaskIds` не меняются.

[Модуль](../../../src/keyboard-order.ts) сверяет полный результат `vendor/reducers.js`
с ожидаемой перестановкой для каждого затронутого списка. Порядок в секции может
отличаться от порядка контекста. [При движении вверх](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/array-move.ts#L40-L78)
без видимого соседа задача доходит до индекса 0, вниз — остаётся на месте.
При отсутствии цели в хранимом списке, посторонних или переставленных ID в снимке
переход отклоняется. Это исключает [конкурентное удаление соседа](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/work-context/store/work-context-meta.helper.ts#L127-L189).
Также не поддержаны отображаемые третьим уровнем строки `nestedUnderId` в контексте
тега. Повторный MOV на одну позицию не идемпотентен: дедупликация по ID операции
остаётся на уровне журнала.

## Effects и подтверждение

[Plugin hooks](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/plugins/plugin-hooks.effects.ts#L287-L380)
используют `dispatch: false`. У автора [локальный effect](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.effects.ts#L539-L626)
может синхронизировать шаблоны подзадач серии. [Удалённый replay](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/local-actions.token.ts#L9-L38)
не генерирует этот эффект. Принимается отдельная запись
[`[TaskRepeatCfg] Update TaskRepeatCfg`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.actions.ts#L26-L44)
`TASK_REPEAT_CFG / UPD` с `isAskToUpdateAllTaskInstances: false` и только
`changes.subTaskTemplates`: непустой массив должен совпасть по порядку, названию,
заметкам и оценке с детьми [последнего экземпляра](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/get-newest-repeat-instance.util.ts).
Нужны включённое наследование и разрешённое автообновление.
[Reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/task-repeat-cfg/store/task-repeat-cfg.reducer.ts#L79-L89)
меняет только правило.

[Unit](../../../test/keyboard-order.test.ts) проверяют синтетические переходы.
Для независимого подтверждения выполнить все направления в оригинальном SP,
включая разные порядки проекта и секции, тег, Planner Today и повторяющегося
родителя. Сверить операции, `subTaskIds`, `taskIds` контекста и секции, шаблоны
после отдельного UPD и неизменность прочих срезов после pull и холодного старта.
