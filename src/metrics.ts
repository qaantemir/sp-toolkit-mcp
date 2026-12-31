import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { reduce } from '../vendor/reducers.js';
import type { Change } from './commands';
import { requireValid, type apply, type State } from './state';

const add = '[Metric] Add Metric';
const update = '[Metric] Update Metric';
const upsert = '[Metric] Upsert Metric';
const remove = '[Metric] Delete Metric';
const log = '[Metric] Log Focus Session';
const kinds = {
  [add]: 'CRT',
  [update]: 'UPD',
  [upsert]: 'UPD',
  [remove]: 'DEL',
  [log]: 'UPD',
} as const;
export const metricTypes: string[] = Object.keys(kinds);

const day = z.iso.date();
const reflection = z.strictObject({
  text: z.string(),
  created: z.int().nonnegative().max(8640000000000000),
});
const sessions = z
  .array(z.int().nonnegative())
  .refine((a) => Number.isSafeInteger(a.reduce((sum, ms) => sum + ms, 0)));
const metric = z.strictObject({
  id: day,
  focusSessions: sessions.optional(),
  notes: z.string().nullish(),
  remindTomorrow: z.boolean().optional(),
  reflections: z.array(reflection).optional(),
  // SP's stars control emits zero when the current rating is clicked again.
  impactOfWork: z.int().min(0).max(4).nullish(),
  energyCheckin: z.int().min(1).max(3).nullish(),
  totalWorkMinutes: z.number().nonnegative().nullish(),
  completedTasks: z.int().nonnegative().nullish(),
  plannedTasks: z.int().nonnegative().nullish(),
});
const slice = z.looseObject({
  ids: z.array(day),
  entities: z.record(day, z.looseObject(metric.shape)),
});
type Metric = z.infer<typeof metric>;

function checked(s: State) {
  requireValid(s.metric !== undefined, 'MISSING_SLICE');
  const parsed = slice.safeParse(s.metric);
  requireValid(parsed.success, 'SNAPSHOT');
  const { ids, entities } = parsed.data;
  requireValid(
    new Set(ids).size === ids.length &&
      Object.keys(entities).length === ids.length &&
      ids.every((id) => entities[id]?.id === id),
    'REFERENCE',
  );
  return parsed.data;
}

export function validateMetrics(s: State) {
  if (s.metric !== undefined) checked(s);
}

const text = z.string().max(8192);
export const expectedMetric = metric.extend({
  notes: text.nullish(),
  reflections: z.array(reflection.extend({ text })).max(100).optional(),
  focusSessions: sessions.max(1000).optional(),
});
const view = z.object(expectedMetric.shape);

function find(s: State, id: string) {
  requireValid(day.safeParse(id).success, 'INVALID_PARAMS');
  return checked(s).entities[id];
}

export function getMetric(s: State, date: string) {
  const row = find(s, date);
  if (!row) return { metric: null };
  const result = view.safeParse(row);
  requireValid(result.success, 'RESULT_LIMIT');
  return { metric: result.data };
}

const duration = z.int().min(1000);
export const focusDuration = duration.max(86400000);
export const metricFields = {
  notes: text.min(1).optional(),
  reflection: text.trim().min(1).optional(),
  impactOfWork: z.int().min(1).max(4).optional(),
  energyCheckin: z.int().min(1).max(3).optional(),
};
const nonempty = (p: object) =>
  Object.keys(p).length > 0 && Object.values(p).every((v) => v !== undefined);
const edit = z.strictObject(metricFields).refine(nonempty);
type Fields = z.infer<typeof edit>;

function changes(fields: Fields, previous?: Metric) {
  const parsed = edit.safeParse(fields);
  requireValid(parsed.success, 'INVALID_PARAMS');
  const { reflection, ...values } = parsed.data;
  if (reflection === undefined) return values;
  const entries = previous?.reflections ?? [];
  requireValid(entries.length <= 1, 'UNSUPPORTED');
  return {
    ...values,
    reflections: [{ text: reflection, created: entries[0]?.created ?? Date.now() }],
  };
}

function change(actionType: keyof typeof kinds, entityId: string, actionPayload: object): Change {
  return {
    actionType,
    entityId,
    entityType: 'METRIC',
    opType: kinds[actionType],
    payload: { actionPayload, entityChanges: [] },
  };
}

// DEFAULT_METRIC_FOR_DAY is used by SP only for missing-day update and focus log.
function newDay(id: string) {
  return { id, focusSessions: [], remindTomorrow: false, reflections: [] };
}

export function createMetric(s: State, date: string, fields: Fields): Change {
  requireValid(!find(s, date), 'CONFLICT');
  return change(add, date, { metric: { ...newDay(date), ...changes(fields) } });
}

export function updateMetric(s: State, id: string, fields: Fields): Change {
  const current = find(s, id);
  requireValid(current, 'NOT_FOUND');
  const patch = changes(fields, current);
  requireValid(!isDeepStrictEqual(current, { ...current, ...patch }), 'CONFLICT');
  return change(update, id, { metric: { id, changes: patch } });
}

export function logFocusSession(s: State, id: string, duration: number): Change {
  requireValid(focusDuration.safeParse(duration).success, 'INVALID_PARAMS');
  const current = find(s, id);
  requireValid(current, 'NOT_FOUND');
  requireValid((current.focusSessions?.length ?? 0) < 1000, 'RESULT_LIMIT');
  return change(log, id, { day: id, duration });
}

export function deleteMetric(s: State, id: string, expected: Metric): Change {
  const current = find(s, id);
  requireValid(current, 'NOT_FOUND');
  requireValid(expectedMetric.safeParse(expected).success, 'INVALID_PARAMS');
  // Compare the entire stored day: an unexposed field must prevent deletion.
  requireValid(isDeepStrictEqual(current, expected), 'CONFLICT');
  return change(remove, id, { id });
}

const patch = metric.omit({ id: true }).refine(nonempty);
const envelope = z.strictObject({
  actionPayload: z.union([
    z.strictObject({ metric }),
    z.strictObject({ metric: z.strictObject({ id: day, changes: patch }) }),
    z.strictObject({ id: day }),
    z.strictObject({ day, duration }),
  ]),
  entityChanges: z.tuple([]),
});

export const applyMetric: typeof apply = (s, op, payload) => {
  const parsed = envelope.safeParse(payload);
  requireValid(parsed.success, 'DELTA');
  const a = parsed.data.actionPayload;
  const id = 'day' in a ? a.day : 'metric' in a ? a.metric.id : a.id;
  const current = checked(s);
  const previous = current.entities[id];
  let type: keyof typeof kinds;
  let expected: Metric | undefined;
  if ('day' in a) {
    type = log;
    const focusSessions = [...(previous?.focusSessions ?? []), a.duration];
    requireValid(sessions.safeParse(focusSessions).success, 'RANGE');
    expected = { ...(previous ?? newDay(id)), focusSessions };
  } else if ('id' in a) {
    type = remove;
    requireValid(previous, 'REFERENCE');
  } else if ('changes' in a.metric) {
    type = update;
    expected = { ...(previous ?? newDay(id)), ...a.metric.changes };
  } else {
    type = op.actionType === add ? add : upsert;
    requireValid(type !== add || !previous, 'REFERENCE');
    expected = { ...previous, ...a.metric };
  }
  requireValid(
    op.entityType === 'METRIC' && op.actionType === type && op.opType === kinds[type],
    'UNSUPPORTED',
  );
  requireValid(
    op.entityId === id && (op.entityIds === undefined || isDeepStrictEqual(op.entityIds, [id])),
    'REFERENCE',
  );

  const entities = { ...current.entities };
  let ids = current.ids;
  if (expected) {
    entities[id] = expected;
    if (!previous) ids = [...ids, id];
  } else {
    delete entities[id];
    ids = ids.filter((key) => key !== id);
  }
  const before = { ...s, tasks: s.task, projects: s.project };
  const next = reduce(before, { type, ...a });
  requireValid(
    isDeepStrictEqual(next, { ...before, metric: { ...current, ids, entities } }),
    'REDUCER',
  );
  return { ...s, metric: next.metric };
};
