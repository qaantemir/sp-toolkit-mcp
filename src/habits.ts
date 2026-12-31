import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { EMPTY_SIMPLE_COUNTER, reduce } from '../vendor/reducers.js';
import type { Change } from './commands';
import { requireValid, type apply, type State } from './state';

const add = '[SimpleCounter] Add SimpleCounter';
const update = '[SimpleCounter] Update SimpleCounter';
const deletion = '[SimpleCounter] Delete SimpleCounter';
const removeMany = '[SimpleCounter] Delete multiple SimpleCounters';
const updateAll = '[SimpleCounter] Update all SimpleCounters';
const order = '[SimpleCounter] Update SimpleCounter Order';
const today = '[SimpleCounter] Set SimpleCounter Counter Today';
const set = '[Simple Counter] Set SimpleCounter Counter For Date';
const sync = '[SimpleCounter] Sync counter time';
const kinds = {
  [add]: 'CRT',
  [update]: 'UPD',
  [deletion]: 'DEL',
  [removeMany]: 'DEL',
  [updateAll]: 'UPD',
  [order]: 'MOV',
  [today]: 'UPD',
  [set]: 'UPD',
  [sync]: 'UPD',
} as const;
export const habitTypes = Object.keys(kinds);

const id = z
  .string()
  .min(1)
  .max(255)
  .refine((k) => k === k.trim() && !(k in Object.prototype) && k !== 'prototype');
const title = z
  .string()
  .min(1)
  .max(500)
  .refine((v) => v === v.trim());
// SP's day charts cannot handle years below 1000 (local-rest-api-simple-counter-routes).
const day = z.iso.date().refine((v) => v >= '1000-01-01');
const value = z.int().nonnegative();
export const habitDuration = z.int().positive().max(86400000);
export const habitType = z.enum(['ClickCounter', 'StopWatch', 'RepeatedCountdownReminder']);
const streak = {
  streakMinValue: z.int().positive().optional(),
  streakMode: z.enum(['specific-days', 'weekly-frequency']).optional(),
  streakWeekDays: z
    .record(z.string().regex(/^[0-6]$/), z.boolean())
    .refine((days) => Object.values(days).some(Boolean))
    .optional(),
  streakWeeklyFrequency: z.int().min(1).max(7).optional(),
  streakDirection: z.enum(['build', 'avoid']).optional(),
};
const streakKeys = Object.keys(streak) as (keyof typeof streak)[];
export const habitFields = {
  isEnabled: z.boolean().optional(),
  isTrackStreaks: z.boolean().optional(),
  ...streak,
  countdownDuration: z.int().positive().optional(),
};
const options = z.strictObject({ type: habitType.optional(), ...habitFields });
const patch = z.strictObject({ title: title.optional(), ...habitFields });
const view = z.object({ id, title: z.string(), ...options.shape });
const icon = z.string().nullable();
const settings = patch.extend({
  type: habitType.optional(),
  isHideButton: z.boolean().optional(),
  icon: icon.optional(),
});
const legacy = z.strictObject({ id, title, countOnDay: z.record(day, value) });
const row = settings.extend({
  ...legacy.shape,
  modified: value.optional(),
  type: habitType,
  isOn: z.literal(false),
  isEnabled: z.boolean(),
  icon,
});
export const habitWinner = row.pick({ title: true, isEnabled: true, countOnDay: true }).partial();
type Counter = z.infer<typeof row>;

function validSettings(c: Counter) {
  if ((c.type === 'RepeatedCountdownReminder') !== (c.countdownDuration !== undefined))
    return false;
  if (!c.isTrackStreaks) return true;
  return (
    (c.streakMinValue ?? 0) >= (c.type === 'StopWatch' ? 60000 : 1) &&
    (c.streakMode === 'weekly-frequency' ? !!c.streakWeeklyFrequency : !!c.streakWeekDays)
  );
}

function find(s: State, key: string) {
  requireValid(s.simpleCounter, 'MISSING_SLICE');
  const c = s.simpleCounter.entities[key];
  requireValid(c?.id === key && s.simpleCounter.ids.includes(key), 'NOT_FOUND');
  return c;
}

export function getHabit(s: State, key: string) {
  const result = view.safeParse(wire(find(s, key)));
  requireValid(result.success, 'COUNTER');
  return result.data;
}

function counter(s: State, key: string) {
  const c = row.safeParse(find(s, key));
  requireValid(c.success && validSettings(c.data), 'UNSUPPORTED');
  return c.data;
}

function change(actionType: keyof typeof kinds, entityId: string, actionPayload: object): Change {
  return {
    actionType,
    entityId,
    entityType: 'SIMPLE_COUNTER',
    opType: kinds[actionType],
    payload: { actionPayload, entityChanges: [] },
  };
}

// The settings dialog clears streak fields when tracking is turned off.
function configure(c: Counter, changes: z.infer<typeof patch>) {
  const next = { ...c, ...changes };
  if (changes.isTrackStreaks === false) {
    for (const k of streakKeys) delete next[k];
  } else if (next.isTrackStreaks && (changes.isTrackStreaks || changes.streakMode)) {
    next.streakMinValue ??= c.type === 'StopWatch' ? 600000 : 1;
    next.streakMode ??= 'specific-days';
    if (next.streakMode === 'weekly-frequency') next.streakWeeklyFrequency ??= 3;
    else next.streakWeekDays ??= { ...EMPTY_SIMPLE_COUNTER.streakWeekDays };
  }
  requireValid(
    validSettings(next) && (next.isTrackStreaks || !streakKeys.some((k) => k in changes)),
    'INVALID_PARAMS',
  );
  return next;
}

export function createHabit(
  s: State,
  name: string,
  key: string,
  fields: z.infer<typeof options> = {},
  logicalToday?: string,
): Change {
  requireValid(s.simpleCounter, 'MISSING_SLICE');
  const parsed = options.safeParse(fields);
  requireValid(
    title.safeParse(name).success &&
      id.safeParse(key).success &&
      parsed.success &&
      Object.values(parsed.data).every((v) => v !== undefined),
    'INVALID_PARAMS',
  );
  requireValid(!(key in s.simpleCounter.entities) && !s.simpleCounter.ids.includes(key), 'CONFLICT');
  const { type = 'ClickCounter', ...changes } = parsed.data;
  const simpleCounter = configure(
    {
      ...structuredClone(EMPTY_SIMPLE_COUNTER),
      id: key,
      title: name,
      type,
      isEnabled: true,
      isOn: false,
      streakMode: 'specific-days',
      streakMinValue: type === 'StopWatch' ? 600000 : 1,
      ...(type === 'RepeatedCountdownReminder' && { countdownDuration: 1800000 }),
    },
    changes,
  );
  // Avoid streaks start at the earliest history entry, even without a slip.
  if (simpleCounter.streakDirection === 'avoid') {
    requireValid(logicalToday && day.safeParse(logicalToday).success, 'INVALID_PARAMS');
    simpleCounter.countOnDay[logicalToday] = 0;
  }
  return change(add, key, { simpleCounter });
}

export function updateHabit(s: State, key: string, fields: z.infer<typeof patch>): Change {
  const c = counter(s, key);
  const parsed = patch.safeParse(fields);
  requireValid(
    parsed.success &&
      Object.keys(parsed.data).length &&
      Object.values(parsed.data).every((v) => v !== undefined),
    'INVALID_PARAMS',
  );
  const next = configure(c, parsed.data);
  // SP dispatches a second Set Today on an empty history. Require the marker first.
  if (next.isTrackStreaks && next.streakDirection === 'avoid')
    requireValid(Object.keys(c.countOnDay).length, 'UNSUPPORTED');
  const changes = { ...parsed.data };
  for (const k of streakKeys)
    if (next[k] !== undefined && c[k] === undefined) Object.assign(changes, { [k]: next[k] });
  return change(update, key, {
    simpleCounter: { id: key, changes },
    ...(changes.isTrackStreaks === false && { clearedFields: [...streakKeys] }),
  });
}

// A replayed clear leaves an own undefined key; JSON drops it in the deletion snapshot.
function wire(c: object) {
  return Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined));
}

export function deleteHabit(s: State, key: string, expectedTitle: string): Change {
  const c = counter(s, key);
  requireValid(c.title === expectedTitle, 'CONFLICT');
  return change(deletion, key, { id: key, simpleCounter: wire(c) });
}

function checkDate(c: Counter, date: string) {
  requireValid(day.safeParse(date).success, 'INVALID_PARAMS');
  if (c.isTrackStreaks && c.streakDirection === 'avoid') {
    const dates = Object.keys(c.countOnDay);
    requireValid(!dates.length || dates.some((d) => d <= date), 'CONFLICT');
  }
}

function absolute(c: Counter, date: string, newVal: number): Change {
  checkDate(c, date);
  requireValid(value.safeParse(newVal).success, 'INVALID_PARAMS');
  return change(set, c.id, { id: c.id, date, newVal });
}

export function setHabit(s: State, key: string, date: string, newVal: number): Change {
  return absolute(counter(s, key), date, newVal);
}

// Clicks and completed countdowns sync as absolute counts, never as local +/- actions.
function adjust(s: State, key: string, date: string, amount: number, direction: 1 | -1) {
  const c = counter(s, key);
  requireValid(c.type !== 'StopWatch', 'UNSUPPORTED');
  requireValid(Number.isSafeInteger(amount) && amount > 0, 'INVALID_PARAMS');
  return absolute(c, date, Math.max(0, (c.countOnDay[date] ?? 0) + direction * amount));
}

export function incrementHabit(s: State, key: string, date: string, amount = 1): Change {
  return adjust(s, key, date, amount, 1);
}

export function decrementHabit(s: State, key: string, date: string, amount = 1): Change {
  return adjust(s, key, date, amount, -1);
}

function total(c: Counter, date: string, duration: number) {
  requireValid(c.type === 'StopWatch', 'UNSUPPORTED');
  const result = (c.countOnDay[date] ?? 0) + duration;
  requireValid(Number.isSafeInteger(result), 'RANGE');
  return result;
}

export function addHabitTime(s: State, key: string, date: string, duration: number): Change {
  const c = counter(s, key);
  checkDate(c, date);
  requireValid(habitDuration.safeParse(duration).success, 'INVALID_PARAMS');
  total(c, date, duration);
  return change(sync, key, { id: key, date, duration });
}

const unique = (keys: string[]) => new Set(keys).size === keys.length;
const ids = z.array(id).min(1).refine(unique);
const cleared = z.enum([...streakKeys, 'isHideButton', 'countdownDuration']);
const envelope = z.strictObject({
  actionPayload: z.union([
    z.strictObject({
      simpleCounter: z.strictObject({ id, changes: settings }),
      clearedFields: z.array(cleared).min(1).refine(unique).optional(),
    }),
    z.strictObject({ simpleCounter: z.union([row, legacy]) }),
    z.strictObject({ id, simpleCounter: row.optional() }),
    z.strictObject({ ids }),
    z.strictObject({ items: z.array(row).min(1) }),
    z.strictObject({ id, date: day, duration: z.int().positive() }),
    z.strictObject({ id, date: day, newVal: value }),
    z.strictObject({ id, today: day, newVal: value }),
  ]),
  entityChanges: z.tuple([]),
});

export const applyHabit: typeof apply = (s, op, payload) => {
  const parsed = envelope.safeParse(payload);
  requireValid(parsed.success, 'DELTA');
  const a = parsed.data.actionPayload;
  const current = s.simpleCounter;
  requireValid(current, 'MISSING_SLICE');
  const expected = { ...current, entities: { ...current.entities } };
  const meta = (type: keyof typeof kinds, keys: string[]) => {
    requireValid(
      op.entityType === 'SIMPLE_COUNTER' && op.actionType === type && op.opType === kinds[type],
      'UNSUPPORTED',
    );
    requireValid(
      op.entityId === keys[0] &&
        (op.entityIds === undefined
          ? !('items' in a || 'ids' in a)
          : isDeepStrictEqual(op.entityIds, keys)),
      'REFERENCE',
    );
  };

  if ('ids' in a) {
    const moving = op.actionType === order;
    meta(moving ? order : removeMany, a.ids);
    const selected = new Set(a.ids);
    for (const key of a.ids) {
      requireValid(current.entities[key]?.id === key, 'REFERENCE');
      if (!moving) {
        counter(s, key);
        delete expected.entities[key];
      }
    }
    // SP only moves the listed slots; disabled counters stay in place.
    let i = 0;
    expected.ids = moving
      ? current.ids.map((k) => (selected.has(k) ? a.ids[i++] : k))
      : current.ids.filter((k) => !selected.has(k));
  } else if ('items' in a) {
    const keys = a.items.map((c) => c.id);
    meta(updateAll, keys);
    // The pinned upsert also deletes omitted IDs. Only admit settings and order changes.
    requireValid(unique(keys) && keys.length === current.ids.length, 'REFERENCE');
    expected.ids = keys;
    for (const item of a.items) {
      const c = counter(s, item.id);
      requireValid(
        c.type === item.type && isDeepStrictEqual(c.countOnDay, item.countOnDay),
        'CONFLICT',
      );
      const next = { ...c, ...item };
      requireValid(validSettings(next), 'DELTA');
      expected.entities[item.id] = next;
    }
  } else if ('id' in a) {
    const key = a.id;
    if ('newVal' in a || 'duration' in a) {
      meta('duration' in a ? sync : 'today' in a ? today : set, [key]);
      const c = find(s, key);
      const date = 'today' in a ? a.today : a.date;
      const n = 'duration' in a ? total(counter(s, key), date, a.duration) : a.newVal;
      expected.entities[key] = { ...c, countOnDay: { ...c.countOnDay, [date]: n } };
    } else {
      meta(deletion, [key]);
      const c = counter(s, key);
      if (a.simpleCounter) {
        // LWW replay stamps modified on each receiver, including after a cold start.
        const { modified, ...stored } = c;
        const { modified: sent, ...copy } = a.simpleCounter;
        requireValid((sent === undefined) === (modified === undefined) &&
          isDeepStrictEqual(copy, wire(stored)), 'CONFLICT');
      }
      delete expected.entities[key];
      expected.ids = current.ids.filter((k) => k !== key);
    }
  } else if ('changes' in a.simpleCounter) {
    const { id: key, changes } = a.simpleCounter;
    meta(update, [key]);
    const c = counter(s, key);
    requireValid(changes.type === undefined || changes.type === c.type, 'UNSUPPORTED');
    const fields = ('clearedFields' in a && a.clearedFields) || [];
    requireValid(
      (Object.keys(changes).length || fields.length) &&
        Object.values(changes).every((v) => v !== undefined) &&
        fields.every((k) => !Object.hasOwn(changes, k)),
      'DELTA',
    );
    const next = { ...c, ...changes };
    for (const k of fields) next[k] = undefined;
    requireValid(validSettings(next), 'DELTA');
    expected.entities[key] = next;
  } else {
    const c = a.simpleCounter;
    meta(add, [c.id]);
    requireValid(!(c.id in current.entities) && !current.ids.includes(c.id), 'REFERENCE');
    requireValid(!('type' in c) || validSettings(c), 'DELTA');
    expected.ids = [...current.ids, c.id];
    expected.entities[c.id] = c;
  }
  const before = { ...s, tasks: s.task, projects: s.project };
  const next = reduce(before, { type: op.actionType, ...a, meta: { isRemote: true } });
  requireValid(isDeepStrictEqual(next, { ...before, simpleCounter: expected }), 'REDUCER');
  return { ...s, simpleCounter: next.simpleCounter };
};
