# Дневные метрики Super Productivity

[English](../../en/research/metrics.md) · [Документация](../README.md)

Сверено с [SP 20.4.0, `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric).
В [реестре SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/core/entity-registry.ts#L234-L244)
`METRIC` — срез `metric` с `ids` и `entities`. ID — календарный день `YYYY-MM-DD`.
Он должен совпадать с `entityId` и единственным элементом `entityIds`, если массив передан.
В [журнале](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L303-L346)
у всех пяти действий пустой `entityChanges`, без локальных `type` и `meta` внутри `actionPayload`.

| [Действие](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric/store/metric.actions.ts) | Код | `actionPayload` | Поведение [reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric/store/metric.reducer.ts#L28-L76) |
|---|---|---|---|
| `[Metric] Add Metric` | CRT | `{metric}` | Добавляет день, MCP отклоняет занятый ID. |
| `[Metric] Update Metric` | UPD | `{metric:{id,changes}}` | Патч; при отсутствии дня SP добавляет его с начальными полями. |
| `[Metric] Upsert Metric` | UPD | `{metric}` | Объединяет поля; новый день получает только переданные поля. Только replay. |
| `[Metric] Log Focus Session` | UPD | `{day,duration}` | Добавляет длительность в мс. При отсутствии дня SP создаёт его с начальными полями. |
| `[Metric] Delete Metric` | DEL | `{id}` | Удаляет запись дня целиком, без каскада. MCP отклоняет отсутствующий ID. |

[Начальные поля](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric/metric.const.ts):
`focusSessions: []`, `reflections: []`, `remindTomorrow: false`.
[Эффект Focus Mode](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/focus-mode/store/focus-mode.effects.ts#L780-L794)
вызывает [MetricService](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric/metric.service.ts#L98-L109)
после завершения сессии. Порог — 1 000 мс. Само действие не меняет таймер или время задачи.
Одинаковые длительности двух разных операций учитываются дважды; дедупликация — по ID операции в клиенте.

## Границы MCP

- `get_metric {date}` возвращает `{metric: null}` для свободного дня. Отсутствие среза — `MISSING_SLICE`.
  Выдаются только поля [модели](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric/metric.model.ts#L5-L34).
  До 1 000 сессий, 100 записей размышлений и 8 192 символов на текст; сохраняется общий лимит ответа 64 КиБ.
- `create_metric {date,…}` и `update_metric {id,…}` принимают хотя бы одно из `notes`, `reflection`,
  `impactOfWork` (1–4), `energyCheckin` (1–3). При replay допустим также [сброс звёзд до нуля](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric/impact-stars/impact-stars.component.ts#L97-L102).
  Для `reflection` сохраняется [исходный `created`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric/reflection-note/reflection-note.component.ts#L151-L170);
  несколько записей не перезаписываются. `notes` — отдельное поле, в форме SP показано `reflection`.
- `log_focus_session {id,duration}` добавляет от 1 000 до 86 400 000 мс.
  В отличие от входящего replay, обе команды изменения требуют существующий день.
  Для корректировки массива сессий используйте [редактор SP](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric/dialog-focus-session-edit/dialog-focus-session-edit.component.ts#L157-L166).
- Для записи нужны `read-write` и свежий `expectedSeq`. `delete_metric {id,expected}` дополнительно
  требует `SP_ALLOW_DESTRUCTIVE_OPERATIONS=true`. `expected` — весь объект `metric` последнего чтения.
  При несовпадении, в том числе из-за скрытых полей, — `CONFLICT`. Проверка локальная,
  не серверный CAS. При гонке удаления и правки у SP [нет отдельного восстановления METRIC](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/core/recreate-fallback.const.ts#L55-L63).

[Модульные проверки](../../../test/metrics.test.ts) используют оригинальный reducer в `vendor/reducers.js`.
[Цикл](../../../test/metrics.mjs) выбирает прошлый день по ID запуска, проверяет отсутствие записи,
помещает маркер запуска в `notes` и сверяет весь день после каждого шага. При посторонней правке
удаление блокируется. Для независимой сверки в изолированном профиле Web сравнить `root.metric`
на каждом шаге и после холодного старта; обратный путь — изменить оценку в SP (`Upsert Metric`).
Модульные проверки сами по себе не подтверждают прохождение Web или облака.
