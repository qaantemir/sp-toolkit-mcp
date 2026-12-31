# Время родителя в Worklog и статистике

[English](../../en/research/worklog-totals.md) · [Документация](../README.md)

**SP 20.4.0, `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`.** Пока у задачи
есть дети, Worklog и Metrics не прибавляют разницу между временем родителя
и суммой детей. Это верно даже для дня, когда время записано только у родителя.
Поэтому менять [расчёт MCP](../../../src/queries.ts#L146-L161) не требуется.

## Откуда берутся разные суммы

- [Reducer SP][reducer] может сохранить превышение: это время самого родителя,
  остаток после удаления ребёнка или уже учтённое изменение при LWW. По одной
  разнице нельзя восстановить отдельную сессию. [Валидация MCP](../../../src/state.ts#L143-L160)
  проверяет, что дневная сумма активного родителя покрывает детей.
- [Worklog][map] показывает строку родителя с его дневным временем, но прибавляет
  к итогам дня, месяца, года и всего периода только задачи без детей.
  [Общие метрики][all] и [метрики проекта][project] получают `totalTimeSpent`
  из Worklog и [используют его без пересчёта][metrics]. [Итоги экспорта по проектам][export]
  тоже пропускают родителей.
- [Today для активных задач][today] берёт задачи **без родителя**, а [статистика
  завершения проекта][completion] суммирует `timeSpent` задач верхнего уровня.
  Здесь превышение входит в итог. После [сжатия архива](archive-repeat.md#перенос-между-архивами-и-сжатие)
  бывший родитель сам становится листом, и Worklog начинает учитывать всю его сумму.
- [Запросы MCP](../../../src/queries.ts#L401-L437) возвращают сохранённый `timeSpent`
  активной задачи через `get_time_spent`, а через `get_worklog` и `get_*_stats`
  по времени — записи и суммы листьев из active, young и old. Строки родителей
  и условный 1 мс для показа задач без времени из [интерфейса SP][fallback] не создаются.
  `get_tag_stats` учитывает только явные теги. В [Worklog SP][context] ребёнок
  без своих тегов [наследует теги родителя для отображения][tags].

## Независимая проверка на синтетике

В Vitest напрямую вызваны функции из чистого `src/app` указанного SHA:
`getCompleteStateForWorkContext` → `mapArchiveToWorklog` → `mapSimpleMetrics`,
отдельно `getProjectTotals`, `getTimeSpentForDay` для корней и `getProjectCompletionStats`.
Вместо диалога `devError` в Node задано исключение. Проверены два варианта
одной семьи в Inbox: тег `g` у родителя и архивного листа, у ребёнка — либо
нет тегов, либо явно задан `g`. Значения в мс:

|Дата|Родитель `t`|Ребёнок `b`|Архивный лист `a`|SP Worklog и `get_daily_stats`|Today, только active|
|---|---:|---:|---:|---:|---:|
|2026-03-01|1500|1250|1250|2500|1500|
|2026-03-02|400|—|—|0|400|

За период: Worklog, Metrics, экспорт по проектам и `get_project_stats` — **2500**.
`get_worklog` вернул две записи за 1 марта; SP сохранил в `logEntries` за 2 марта
строку на 400 при нулевом итоге дня. `get_time_spent(t)` и завершение проекта
с единственным активным корнем — **1900**. Для `g` без явного тега у ребёнка:
SP **2500**, MCP **1250**; с явным тегом — **2500** у обоих.

Обе прямые сверки прошли в памяти, без запуска Web. [Регрессия MCP](../../../test/queries.test.ts#L22-L53)
проверяет вариант без тега у ребёнка и отказ при недоборе за один день.
`node_modules/.bin/vitest run test/queries.test.ts test/worklog.test.ts test/archive.test.ts`
— 84/84, без сборки.

[reducer]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/store/task.reducer.util.ts#L86-L109
[map]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/worklog/util/map-archive-to-worklog.ts#L94-L135
[all]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric/all-tasks-metrics.service.ts#L37-L46
[project]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric/project-metrics.service.ts#L29-L39
[metrics]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric/metric.util.ts#L10-L22
[export]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/worklog/worklog-export/worklog-project-totals.util.ts#L28-L42
[today]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/work-context/work-context.service.ts#L687-L705
[completion]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/project/project-completion-stats.util.ts#L28-L41
[fallback]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/worklog/util/map-archive-to-worklog.ts#L18-L43
[context]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/worklog/util/get-complete-state-for-work-context.util.ts#L55-L75
[tags]: https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/tasks/util/resolve-display-tag-ids.util.ts#L3-L17
