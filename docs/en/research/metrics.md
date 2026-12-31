# Daily Metrics of Super Productivity

[Русский](../../ru/research/metrics.md) · [Documentation](../README.md)

Verified against [SP 20.4.0,
`6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8`](https://github.com/super-productivity/super-productivity/tree/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric).
In the [SP
registry](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/core/entity-registry.ts#L234-L244)
`METRIC` — a state slice `metric` with `ids` and `entities`. ID is a calendar day
`YYYY-MM-DD`. It must match `entityId` and be the sole element of `entityIds` if an array is
provided. In the
[journal](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/capture/operation-log.effects.ts#L303-L346)
all five actions have an empty `entityChanges`, with no local `type` or `meta` inside
`actionPayload`.

| [Action](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric/store/metric.actions.ts) | Code | `actionPayload` | Behavior [reducer](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric/store/metric.reducer.ts#L28-L76) |
|---|---|---|---|
| `[Metric] Add Metric` | CRT | `{metric}` | Adds a day, MCP rejects occupied ID. |
| `[Metric] Update Metric` | UPD | `{metric:{id,changes}}` | Patch; if the day is missing in SP, it adds it with initial fields. |
| `[Metric] Upsert Metric` | UPD | `{metric}` | Merges fields; a new day receives only the provided fields. Only replay. |
| `[Metric] Log Focus Session` | UPD | `{day,duration}` | Adds duration in ms. If the day is missing, SP creates it with initial fields. |
| `[Metric] Delete Metric` | DEL | `{id}` | Deletes the entire day entry without cascade. MCP rejects a missing ID. |

[Initial
fields](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric/metric.const.ts):
`focusSessions: []`, `reflections: []`, `remindTomorrow: false`. [Focus Mode
effect](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/focus-mode/store/focus-mode.effects.ts#L780-L794)
triggers
[MetricService](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric/metric.service.ts#L98-L109)
after session completion. Threshold — 1 000 ms. The action itself does not modify the timer or
task duration. Durations of two different operations are counted twice; deduplication is based
on operation ID in the client.

## MCP Boundaries

- `get_metric {date}` returns `{metric: null}` for a free day. Missing slice —
  `MISSING_SLICE`. Only fields from the
  [model](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric/metric.model.ts#L5-L34)
  are returned. Up to 1,000 sessions, 100 reflection entries, and 8,192 characters in text;
  the total response size limit is 64 KiB.
- `create_metric {date,…}` and `update_metric {id,…}` require at least one of `notes`,
  `reflection`, `impactOfWork` (1–4) or `energyCheckin` (1–3). Replay also accepts [resetting
  stars to
  zero](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric/impact-stars/impact-stars.component.ts#L97-L102).
  For `reflection` the [original
  `created`](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric/reflection-note/reflection-note.component.ts#L151-L170)
  is preserved. Multiple entries are not overwritten. `notes` is separate; the SP form
  displays `reflection`.
- `log_focus_session {id,duration}` adds between 1,000 and 86,400,000 ms. Unlike incoming
  replay, both change commands require an existing day. To adjust the session array, use the
  [SP
  Editor](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/features/metric/dialog-focus-session-edit/dialog-focus-session-edit.component.ts#L157-L166).
- For a write, `read-write` and a fresh `expectedSeq` are required.
  `delete_metric {id,expected}` additionally requires `SP_ALLOW_DESTRUCTIVE_OPERATIONS=true`.
  `expected` is the entire `metric` object from the last read. In case of mismatch, including
  due to hidden fields, a `CONFLICT` is returned. The check is local and not a server-side
  CAS. In case of a race between deletion and editing, SP [does not have separate recovery for
  METRIC](https://github.com/super-productivity/super-productivity/blob/6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8/src/app/op-log/core/recreate-fallback.const.ts#L55-L63).

[Module checks](../../../test/metrics.test.ts) use the original reducer from
`vendor/reducers.js`. [Cycle](../../../test/metrics.mjs) selects the previous day by run ID,
checks for the absence of an entry, places a run marker in `notes`, and verifies the entire
day after each step. Edits by third parties are blocked during deletion. For independent
verification in an isolated Web profile, compare `root.metric` at each step and after cold
start; the reverse path involves updating the metric in SP (`Upsert Metric`). Module checks
themselves do not confirm passage through Web or the cloud.
