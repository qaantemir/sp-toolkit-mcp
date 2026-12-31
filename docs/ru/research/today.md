# Today: автопланирование по дедлайну и перестановка карточки

[English](../../en/research/today.md) · [Документация](../README.md)

Сверено с [SP 20.4.0, `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8).
[`TODAY.taskIds` хранит порядок](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/work-context/store/work-context.selectors.ts#L31-L121).
Видимость зависит от `dueDay` или `dueWithTime` и родителя. `TODAY` не добавляется
в `task.tagIds`. Сохранённый порядок может содержать скрытые позиции.

## Контракт журнала

| Creator | Метаданные | `actionPayload` |
|---|---|---|
| [`[Task Shared] planDeadlineTasksForToday`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L374-L387) | `TASK / UPD`, `entityIds = taskIds` | `{taskIds, today, startOfNextDayDiffMs}` |
| [`[Task Shared] moveTaskInTodayTagList`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared.actions.ts#L543-L555) | `TASK / MOV`, **`[toTaskId, fromTaskId]`** | `{toTaskId, fromTaskId}`; только replay |
| [`[WorkContextMeta] Move Task in Today`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/work-context/store/work-context-meta.actions.ts#L14-L32) | `TAG / MOV`, `entityId = "TODAY"` | `{taskId, afterTaskId, workContextType: "TAG", workContextId: "TODAY", src: "UNDONE", target: "UNDONE"}` |

У обоих Task Shared `meta.isBulk: true`. [Захват](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L262-L346)
берёт первый ID как `entityId`, исключает `type` и `meta`, пишет
`{actionPayload, entityChanges: []}`. [Сервер](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/conflict.ts#L695-L706)
может [опустить список](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/packages/super-sync-server/src/sync/services/operation-download.service.ts#L75-L85)
для одного ID. [SP сопоставляет множество ID с расшифрованным телом](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/verify-decrypted-op-integrity.ts#L326-L408).
[`applyToday`](../../../src/today.ts) требует также точного порядка, уникальности,
1–1000 ID и строгой схемы. Неизвестные задачи, архивные ID, дубли или отсутствующие
записи в сохранённом порядке блокируют шаг. Состояние проверяется через `validate`,
а полный корень после `vendor/reducers.js` — по независимо рассчитанному результату.
При расхождении или исключении возвращается `REDUCER` без содержимого операции.

## Дедлайн

[TaskDueEffects](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task-due.effects.ts#L158-L300)
при смене дня может сначала отправить обычный `planTasksForToday`, затем отдельный
`planDeadlineTasksForToday`. Replay использует только переданные ID, день ISO
и [смещение](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/start-of-next-day.util.ts#L60-L86)
00:00–23:59 в миллисекундах с точностью до минуты. Время переводится в день
[после вычитания смещения в TZ процесса](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/util/get-db-date-str.ts#L9-L21).
Часы replay, `op.timestamp` и текущие настройки не подменяют контекст автора.

[Meta-reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-deadline.reducer.ts#L260-L269)
стабильно обрабатывает родителей раньше детей. [Решение по каждой задаче](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/util/get-deadline-auto-plan-fields.ts#L63-L135):

- Завершённая задача, иной дедлайн, будущий план или ребёнок родителя, уже
  присутствующего в порядке либо запланированного на этот день, остаются как есть.
- При действующем плане на этот день восстанавливается только недостающая позиция.
  Новые ID [по одному добавляются в начало](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-deadline.reducer.ts#L30-L95).
- Для задачи без плана или с просроченным планом меняется `dueDay`, ID удаляется
  [из всех дней Planner](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-helpers.ts#L482-L512).
  Пустые дни сохраняются. У просроченного плана со временем очищаются `dueWithTime`
  и `remindAt`, поля дедлайна сохраняются. Нужен валидный `planner.days`.

[Локальная очистка просроченных](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task-due.effects.ts#L109-L156)
не синхронизируется. [Восстановление порядка через `updateTag`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.effects.ts#L168-L278)
защищено `skipDuringSyncWindow()`; такую отдельную запись модуль не создаёт.
Суженный после конфликта [пакет SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/sync/preserve-partial-bulk-plan.util.ts#L178-L210)
проверяется как самостоятельное действие. Разрешение конфликта не входит в replay.

## Перестановка и подключение

Старый [MOV](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/root-store/meta/task-shared-meta-reducers/task-shared-scheduling.reducer.ts#L301-L322)
ставит `fromTaskId` **перед** `toTaskId`. [Текущий Planner](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/planner/planner-day/planner-day.component.ts#L224-L263)
использует [tag reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.reducer.ts#L225-L259):
**после** `afterTaskId`, `null` — в начало. Требуются разные существующие позиции
карточки и якоря. Проверяется только перестановка `TODAY.taskIds`, включая скрытые
позиции; при replay видимость на текущую дату не вычисляется. Задачи, секции,
проект, backlog и Planner не меняются. [Effects смены статуса](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task-related-model.effects.ts#L90-L135)
слушают `LOCAL_ACTIONS` и не срабатывают на `UNDONE → UNDONE`.

Для [реестра](../../../src/state.ts): `if (isToday(op)) return applyToday(s, op, payload);`
до `applyOrdering`. `todayTypes` содержит только два Task Shared; `isToday`
дополнительно различает `TAG/TODAY` и одноимённый `PROJECT` MOV.
`reorderToday(state, taskId, afterTaskId)` готовит `Change` с ID `TODAY` и
проверяет его локально. Обе карточки должны быть открытыми основными задачами
активных проектов на текущий логический день, без времени, напоминания и секции
Today. Маркеры `SP-TEST-`, отсутствующие позиции и неизменный порядок отклоняются.

## Проверки

[`test/today.test.ts`](../../../test/today.test.ts): 12 проверок, включая повтор,
границу дня, дерево, сохранение сторонних срезов и отказ при частичном результате.
Отдельно в Node из pinned checkout собраны в памяти оригинальные creators,
meta-reducers section/scheduling/deadline и пять feature reducers
(tasks, projects, tag, planner, section). Сравнение полных состояний совпало
на семи шагах: пакет, повтор, одиночный план, два старых MOV, новый MOV после
якоря и в начало. Для независимого подтверждения в SP Web нужны сверка журнала,
сырого порядка и видимых карточек, дат, напоминаний, секций и Planner после
синхронизации и холодного старта.
## Входящее восстановление порядка в beta

В SP 20.4.0 [эффект восстановления TODAY](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tag/store/tag.effects.ts)
может отправить `[Tag] Update Tag` с единственным изменением `taskIds`.
`tagAdapter.updateOne` меняет порядок без изменения дат задач.
В [replay](../../../src/state.ts) разрешён только TODAY с уникальными существующими
задачами. Произвольная замена связей других тегов отклоняется.
Регрессия: [secondary reducers](../../../test/queries.test.ts).
