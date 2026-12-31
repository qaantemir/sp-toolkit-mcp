# Parent Time in Worklog and Statistics

[Русский](../../ru/research/worklog-totals.md) · [Documentation](../README.md)

**SP 20.4.0, `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`.** While a task has children, Worklog
and Metrics do not add the difference between the parent's time and the sum of the children's
times. This holds true even on days when time is recorded only for the parent. Therefore,
modifying the [MCP calculation](../../../src/queries.ts#L146-L161) is not required.

## Where do different sums come from?

- [Reducer SP][reducer] can preserve overrun: this is the time of the parent itself, the
  remainder after child removal, or already accounted change during LWW. A single difference
  cannot restore an individual session. [MCP Validation](../../../src/state.ts#L143-L160) checks
  that the daily sum of the active parent covers its children.
- [Worklog][map] shows the parent row with its daily time, but adds to daily, monthly, yearly,
  and total period totals only tasks without children. [General metrics][all] and [project
  metrics][project] obtain `totalTimeSpent` from Worklog and [use it without
  recalculation][metrics]. [Project export summaries][export] also exclude parents.
- [Today for active tasks][today] takes tasks **without a parent**, while [project completion
  statistics][completion] sums up `timeSpent` of top-level tasks. Here, overages are included
  in the total. After [archive
  compression](archive-repeat.md#moving-tasks-between-archives-and-compressing-them), the
  former parent becomes a leaf task itself, and Worklog starts accounting for its full sum.
- MCP [requests](../../../src/queries.ts#L401-L437) return the saved `timeSpent` of an active
  task via `get_time_spent`, and time records and sums of leaf tasks from active, young, and
  old tasks via `get_worklog` and `get_*_stats`. Parent rows and a conditional 1 ms value for
  displaying tasks without time are not created in the [SP interface][fallback].
  `get_tag_stats` considers only explicit tags. In [Worklog SP][context], a child task without
  its own tags [inherits parent tags for display][tags].

## Independent verification on synthetic data

In Vitest, functions from pure `src/app` are directly invoked by specified SHA:
`getCompleteStateForWorkContext` → `mapArchiveToWorklog` → `mapSimpleMetrics`, separately
`getProjectTotals`, `getTimeSpentForDay` for roots and `getProjectCompletionStats`. Instead of
a `devError` dialog in Node, an exception is thrown. Two variants of one family in Inbox have
been verified: tag `g` on the parent and on the archived leaf; on the child — either no tags
or explicitly set `g`. Values in ms:

|Date|Parent `t`|Child `b`|Archived leaf `a`|SP Worklog and `get_daily_stats`|Today, only active|
|---|---:|---:|---:|---:|---:|
|2026-03-01|1500|1250|1250|2500|1500|
|2026-03-02|400|—|—|0|400|

For the period, Worklog, Metrics, project export and `get_project_stats` all gave **2500**.
`get_worklog` returned two entries for March 1. SP retained a row of 400 in `logEntries` for
March 2 despite a zero total for that day. `get_time_spent(t)` and project completion with a
single active root gave **1900**. For `g` without an explicit tag on the child, SP gave
**2500**, MCP **1250**. With an explicit tag both gave **2500**.

Both direct verifications passed in memory, without launching Web. [Regression
MCP](../../../test/queries.test.ts#L22-L53) checks the variant without a tag on the child and
rejection upon deficit for one day.
`node_modules/.bin/vitest run test/queries.test.ts test/worklog.test.ts test/archive.test.ts`
— 84/84, without build.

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
