import { expect, test, vi } from 'vitest';
import { commands, type Change } from '../src/commands';
import { queries } from '../src/queries';
import { apply, snapshot, validate, type State } from '../src/state';
import {
  addHabitTime,
  applyHabit,
  createHabit,
  decrementHabit,
  deleteHabit,
  getHabit,
  incrementHabit,
  setHabit,
  updateHabit,
} from '../src/habits';
import { fixture, group } from './examples';
import { habitCycle } from './habits.mjs';

const initial = snapshot.parse(fixture());
const id = 'fresh';
const date = '2024-02-29';
const add = createHabit(initial, 'Walk', id);
const state = apply(initial, add, add.payload);

function replay(s: State, op: Change) {
  const next = apply(s, op, JSON.parse(JSON.stringify(op.payload)));
  validate(next);
  return next;
}

function read(s: State, name: keyof typeof queries, args: object) {
  const q = queries[name];
  const cursor = { state: s, seq: 1, receivedAt: 1, clock: {}, seen: new Set<string>() };
  return q.execute(cursor, q.parse(args));
}

test('pinned reducer preserves other dates and counters through edit and deletion', () => {
  expect(state.simpleCounter!.entities[id]).toMatchObject({
    type: 'ClickCounter',
    isEnabled: true,
    countOnDay: {},
  });
  let s = state;
  for (const op of [setHabit(s, id, date, 2), incrementHabit(s, id, '2024-03-01')])
    s = apply(s, op, op.payload);
  const inc = incrementHabit(s, id, date, 3);
  expect(inc.payload.actionPayload).toEqual({ id, date, newVal: 5 });
  s = apply(s, inc, inc.payload);
  const dec = decrementHabit(s, id, date, 7);
  s = apply(s, dec, dec.payload);
  const edit = updateHabit(s, id, { title: 'Run', isEnabled: false });
  s = applyHabit(s, edit, edit.payload);
  validate(s);
  expect(s.simpleCounter!.entities[id]).toMatchObject({
    title: 'Run',
    isEnabled: false,
    countOnDay: { [date]: 0, '2024-03-01': 1 },
  });
  const del = deleteHabit(s, id, 'Run');
  expect(del.payload.actionPayload).toEqual({ id, simpleCounter: s.simpleCounter!.entities[id] });
  expect(applyHabit(s, del, del.payload).simpleCounter).toEqual(initial.simpleCounter);
  expect(applyHabit(s, del, { actionPayload: { id }, entityChanges: [] }).simpleCounter).toEqual(
    initial.simpleCounter,
  );
  expect(state.simpleCounter!.entities[id].countOnDay).toEqual({});
});

test('reject invalid inputs, unsafe arithmetic and an invalid stopwatch goal', () => {
  expect(() => createHabit(state, 'Walk', id)).toThrow('CONFLICT');
  expect(() => createHabit(state, ' ', 'other')).toThrow('INVALID_PARAMS');
  expect(() => createHabit(state, 'Walk', 'constructor')).toThrow('INVALID_PARAMS');
  expect(() => updateHabit(state, id, {})).toThrow('INVALID_PARAMS');
  expect(() => deleteHabit(state, id, 'Old')).toThrow('CONFLICT');
  expect(() => setHabit(state, id, '2023-02-29', 1)).toThrow('INVALID_PARAMS');
  expect(() => setHabit(state, id, date, -1)).toThrow('INVALID_PARAMS');
  expect(() => incrementHabit(state, id, date, 0.5)).toThrow('INVALID_PARAMS');
  expect(() => decrementHabit(state, id, date, -1)).toThrow('INVALID_PARAMS');
  expect(() => incrementHabit(initial, id, date)).toThrow('NOT_FOUND');
  const copy = structuredClone(state);
  copy.simpleCounter!.entities[id].countOnDay[date] = Number.MAX_SAFE_INTEGER;
  expect(() => incrementHabit(copy, id, date)).toThrow('INVALID_PARAMS');
  copy.simpleCounter!.entities[id].type = 'StopWatch';
  expect(() => deleteHabit(copy, id, 'Walk')).toThrow('UNSUPPORTED');
});

test('reject mismatched metadata, stale snapshots and unhandled updates', () => {
  const del = deleteHabit(state, id, 'Walk');
  const edit = updateHabit(state, id, { title: 'Run' });
  const changed = applyHabit(state, edit, edit.payload);
  expect(() => applyHabit(changed, del, del.payload)).toThrow('CONFLICT');
  expect(() => applyHabit(state, { ...del, entityIds: ['other'] }, del.payload)).toThrow(
    'REFERENCE',
  );
  expect(() => applyHabit(state, edit, del.payload)).toThrow('UNSUPPORTED');
  expect(() =>
    applyHabit(state, edit, {
      actionPayload: { simpleCounter: { id, changes: { countOnDay: {} } } },
      entityChanges: [],
    }),
  ).toThrow('DELTA');
  expect(() =>
    applyHabit(state, edit, {
      actionPayload: { ...edit.payload.actionPayload, clearedFields: ['title'] },
      entityChanges: [],
    }),
  ).toThrow('DELTA');
});

test('avoid starts at the logical day and keeps its history across schedule and direction edits', () => {
  const fields = { streakWeekDays: { 4: true }, streakDirection: 'avoid' } as const;
  const op = createHabit(initial, 'Limit', id, fields, date);
  const created = replay(initial, op);
  expect(created.simpleCounter!.entities[id].countOnDay).toEqual({ [date]: 0 });
  expect(() => setHabit(created, id, '2024-02-28', 1)).toThrow('CONFLICT');
  expect(() => updateHabit(state, id, fields)).toThrow('UNSUPPORTED');
  expect(() => createHabit(initial, 'Limit', id, fields)).toThrow('INVALID_PARAMS');
  const seeded = replay(state, setHabit(state, id, date, 0));
  const avoid = replay(seeded, updateHabit(seeded, id, fields));
  const logged = replay(avoid, incrementHabit(avoid, id, date));
  const weekly = {
    streakMode: 'weekly-frequency',
    streakWeeklyFrequency: 1,
    streakMinValue: 1,
    streakDirection: 'build',
    isEnabled: false,
  } as const;
  const edited = replay(logged, updateHabit(logged, id, weekly));
  expect(getHabit(edited, id)).toMatchObject({ ...weekly, streakWeekDays: fields.streakWeekDays });
  expect(getHabit(edited, id)).not.toHaveProperty('countOnDay');
  expect(edited.simpleCounter!.entities[id].countOnDay).toEqual({ [date]: 1 });
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(2024, 2, 1, 2));
    const late = { ...initial, globalConfig: { misc: { startOfNextDayTime: '04:00' } } };
    const command = commands.create_habit.prepare(late, { expectedSeq: 1, title: 'Limit', ...fields });
    expect(replay(late, command).simpleCounter!.entities[command.entityId].countOnDay).toEqual({
      [date]: 0,
    });
    vi.setSystemTime(new Date(2024, 2, 1, 12));
    for (const [s, streak] of [[created, 1], [avoid, 1], [logged, 0], [edited, 1]] as const)
      expect(read(s, 'get_habit_streak', { id })).toEqual({ streak });
  } finally {
    vi.useRealTimers();
  }
});

test('SP settings dialog and clearedFields survive JSON, re-enable and deletion', () => {
  const changes = {
    title: 'Run', type: 'ClickCounter', icon: null, isEnabled: true, isTrackStreaks: true,
    streakMinValue: 5, streakMode: 'specific-days', streakWeekDays: { 1: true, 6: false },
    streakWeeklyFrequency: 3, streakDirection: 'build',
  };
  const edit = updateHabit(state, id, { title: 'Run' });
  const saved = replay(state, {
    ...edit,
    payload: {
      actionPayload: { simpleCounter: { id, changes }, clearedFields: ['isHideButton', 'countdownDuration'] },
      entityChanges: [],
    },
  });
  expect(saved.simpleCounter!.entities[id]).toMatchObject(changes);
  const off = updateHabit(saved, id, { isTrackStreaks: false });
  const keys = ['streakMinValue', 'streakMode', 'streakWeekDays', 'streakWeeklyFrequency', 'streakDirection'];
  expect(off.payload.actionPayload).toEqual({
    simpleCounter: { id, changes: { isTrackStreaks: false } },
    clearedFields: keys,
  });
  const stopped = replay(saved, off);
  for (const k of keys) expect(stopped.simpleCounter!.entities[id][k]).toBeUndefined();
  for (const k of keys) expect(getHabit(stopped, id)).not.toHaveProperty(k);
  const enabled = replay(stopped, updateHabit(stopped, id, { isTrackStreaks: true }));
  expect(getHabit(enabled, id)).toMatchObject({
    isTrackStreaks: true, streakMode: 'specific-days', streakWeekDays: { 1: true }, streakMinValue: 1,
  });
  expect(replay(stopped, deleteHabit(stopped, id, 'Run'))).toEqual(initial);
});

test('strict settings cannot rewrite history, units, identity or local running state', () => {
  const invalid: Record<string, unknown>[] = [
    { streakMinValue: 0 }, { streakMinValue: 1.5 }, { streakWeeklyFrequency: 8 },
    { streakWeeklyFrequency: 0 }, { streakWeekDays: {} }, { streakWeekDays: { 0: false } },
    { streakWeekDays: { 7: true } }, { streakWeekDays: { 1: 1 } }, { streakMode: 'weekly' },
    { streakDirection: 'none' }, { isEnabled: 'yes' }, { isEnabled: undefined },
    { isTrackStreaks: false, streakMinValue: 1 }, { countdownDuration: 1000 },
    { countOnDay: {} }, { isOn: true }, { id: 'other' },
  ];
  for (const fields of invalid) {
    expect(() => updateHabit(state, id, fields)).toThrow('INVALID_PARAMS');
    expect(() => createHabit(initial, 'Count', id, fields)).toThrow('INVALID_PARAMS');
  }
  const edit = updateHabit(state, id, { title: 'New' });
  const remote = (changes: object, clearedFields?: string[]) =>
    apply(state, edit, { actionPayload: { simpleCounter: { id, changes }, clearedFields }, entityChanges: [] });
  for (const fields of [['id'], ['countOnDay'], ['type'], ['isOn'], ['streakMode', 'streakMode']])
    expect(() => remote({ isTrackStreaks: false }, fields)).toThrow('DELTA');
  expect(() => remote({ streakMode: 'specific-days' }, ['streakMode'])).toThrow('DELTA');
  expect(() => remote({ isEnabled: undefined })).toThrow('DELTA');
  expect(() => remote({}, ['streakWeekDays'])).toThrow('DELTA');
  expect(() => remote({ type: 'StopWatch' })).toThrow('UNSUPPORTED');
  expect(() => replay(state, add)).toThrow('REFERENCE');
  const active = structuredClone(state);
  active.simpleCounter!.entities[id].isOn = true;
  expect(() => deleteHabit(active, id, 'Walk')).toThrow('UNSUPPORTED');
  expect(() => updateHabit(active, id, { isEnabled: false })).toThrow('UNSUPPORTED');
});

const watch = replay(initial, createHabit(initial, 'Desk', id, { type: 'StopWatch' }));

test('StopWatch uses additive remote milliseconds and absolute Web flushes, not clicks', () => {
  expect(getHabit(watch, id)).toMatchObject({ type: 'StopWatch', streakMinValue: 600000 });
  const first = replay(watch, setHabit(watch, id, '2024-02-28', 20));
  const time = addHabitTime(first, id, date, 60001);
  expect(time).toEqual({
    entityId: id, entityType: 'SIMPLE_COUNTER', opType: 'UPD',
    actionType: '[SimpleCounter] Sync counter time',
    payload: { actionPayload: { id, date, duration: 60001 }, entityChanges: [] },
  });
  const one = replay(first, time);
  const two = replay(one, addHabitTime(one, id, date, 250));
  expect(two.simpleCounter!.entities[id].countOnDay).toEqual({ '2024-02-28': 20, [date]: 60251 });
  const flushed = replay(two, {
    ...time, actionType: '[SimpleCounter] Set SimpleCounter Counter Today',
    payload: { actionPayload: { id, today: date, newVal: 61251 }, entityChanges: [] },
  });
  expect(flushed.simpleCounter!.entities[id].countOnDay).toEqual({ '2024-02-28': 20, [date]: 61251 });
  expect(watch.simpleCounter!.entities[id].countOnDay).toEqual({});
  expect(() => replay(flushed, deleteHabit(two, id, 'Desk'))).toThrow('CONFLICT');
  expect(replay(flushed, deleteHabit(flushed, id, 'Desk'))).toEqual(initial);
  expect(() => incrementHabit(watch, id, date)).toThrow('UNSUPPORTED');
  expect(() => decrementHabit(watch, id, date)).toThrow('UNSUPPORTED');
  expect(() => updateHabit(watch, id, { streakMinValue: 59999 })).toThrow('INVALID_PARAMS');
});

test('reject malformed time deltas, cross-counter writes, overflow and forged metadata', () => {
  const op = addHabitTime(watch, id, date, 1);
  const args = { expectedSeq: 1, id, date, duration: 1 };
  expect(commands.add_habit_time.prepare(watch, args)).toEqual(op);
  expect(() => commands.add_habit_time.prepare(watch, { ...args, duration: 0 })).toThrow('INVALID_PARAMS');
  expect(() => commands.add_habit_time.prepare(watch, { ...args, isOn: true })).toThrow('INVALID_PARAMS');
  expect(() => commands.update_habit.prepare(watch, { expectedSeq: 1, id, countOnDay: {} })).toThrow('INVALID_PARAMS');
  expect(commands.delete_habit.destructive).toBe(true);
  expect(commands.set_habit_value.destructive).toBe(true);
  for (const duration of [0, -1, 0.1, 86400001])
    expect(() => addHabitTime(watch, id, date, duration)).toThrow('INVALID_PARAMS');
  expect(() => addHabitTime(watch, id, '2024-02-30', 1)).toThrow('INVALID_PARAMS');
  expect(() => addHabitTime(state, id, date, 1)).toThrow('UNSUPPORTED');
  expect(() => replay(state, op)).toThrow('UNSUPPORTED');
  expect(() => replay(initial, op)).toThrow('NOT_FOUND');
  const max = replay(watch, setHabit(watch, id, date, Number.MAX_SAFE_INTEGER));
  expect(() => addHabitTime(max, id, date, 1)).toThrow('RANGE');
  expect(() => replay(max, op)).toThrow('RANGE');
  for (const change of [{ opType: 'CRT' }, { entityType: 'TASK' }, { actionType: '[SimpleCounter] Tick Local' }])
    expect(() => applyHabit(watch, { ...op, ...change }, op.payload)).toThrow('UNSUPPORTED');
  for (const fields of [{ duration: -1 }, { duration: 0.2 }, { meta: {} }, { date: 'not-a-date' }])
    expect(() => apply(watch, op, {
      actionPayload: { ...op.payload.actionPayload, ...fields }, entityChanges: [],
    })).toThrow('DELTA');
  expect(() => apply(watch, op, { ...op.payload, entityChanges: [{}] })).toThrow('DELTA');
});

test('countdown duration is milliseconds; its history records completed sessions', () => {
  const fields = { type: 'RepeatedCountdownReminder' } as const;
  const timer = replay(initial, createHabit(initial, 'Break', id, fields));
  expect(getHabit(timer, id).countdownDuration).toBe(1800000);
  const counted = replay(timer, incrementHabit(timer, id, date));
  const adjusted = replay(counted, updateHabit(counted, id, { countdownDuration: 60000 }));
  expect(adjusted.simpleCounter!.entities[id]).toMatchObject({
    countdownDuration: 60000, countOnDay: { [date]: 1 }, isOn: false,
  });
  expect(() => addHabitTime(adjusted, id, date, 1)).toThrow('UNSUPPORTED');
  expect(() => createHabit(initial, 'Break', id, { ...fields, countdownDuration: 0 })).toThrow('INVALID_PARAMS');
  expect(replay(adjusted, deleteHabit(adjusted, id, 'Break'))).toEqual(initial);
});

const order = '[SimpleCounter] Update SimpleCounter Order';
const remove = '[SimpleCounter] Delete multiple SimpleCounters';
const bulk = '[SimpleCounter] Update all SimpleCounters';
function many(actionType: string, ids: string[], items?: object[]): Change {
  return {
    actionType,
    entityId: ids[0],
    entityIds: ids,
    entityType: 'SIMPLE_COUNTER',
    opType: actionType === order ? 'MOV' : actionType === bulk ? 'UPD' : 'DEL',
    payload: { actionPayload: items ? { items } : { ids }, entityChanges: [] },
  };
}
type Habit = NonNullable<State['simpleCounter']>['entities'][string];
const middle: Habit = { ...state.simpleCounter!.entities[id], id: 'hidden', isEnabled: false };
const first: Habit = { ...state.simpleCounter!.entities[id], countOnDay: { [date]: 2 } };
const last: Habit = { ...watch.simpleCounter!.entities[id], id: 'last' };
const three = snapshot.parse({ ...fixture(), simpleCounter: group(first, middle, last) });

test('order changes selected slots only; verified bulk settings preserve history; explicit multi-delete removes just its targets', () => {
  const keys = [last.id, first.id];
  const moved = replay(three, many(order, keys));
  expect(moved.simpleCounter).toEqual(group(last, middle, first));
  const items = [{ ...middle, isEnabled: true }, { ...first, title: 'Steps' }, last];
  const updated = replay(moved, many(bulk, items.map((c) => c.id), items));
  expect(updated.simpleCounter).toEqual(group(...items));
  expect(replay(updated, many(remove, keys)).simpleCounter).toEqual(group(items[0]));
  expect(three.simpleCounter).toEqual(group(first, middle, last));
});

test('no implicit delete, insert, rekey, duplicate, history replacement or unit change via bulk settings', () => {
  const items = [first, middle, last];
  for (const bad of [
    [first, last],
    [first, first, last],
    [first, middle, { ...last, id: 'unknown' }],
    [first, middle, { ...last, type: 'ClickCounter' }],
    [{ ...first, countOnDay: {} }, middle, last],
    [{ ...first, countOnDay: { [date]: 3 } }, middle, last],
    [first, middle, { ...last, isOn: true }],
    [first, middle, { ...last, unrecognized: true }],
  ]) {
    expect(() => replay(three, many(bulk, bad.map((c) => c.id), bad))).toThrow();
    expect(three.simpleCounter).toEqual(group(...items));
  }
  for (const action of [order, remove, bulk]) {
    const op = many(action, three.simpleCounter!.ids, action === bulk ? items : undefined);
    for (const override of [{ entityId: 'wrong' }, { entityIds: undefined }, { entityIds: [first.id] }])
      expect(() => replay(three, { ...op, ...override })).toThrow('REFERENCE');
    expect(() => replay(three, { ...op, opType: 'CRT' })).toThrow('UNSUPPORTED');
    if (action !== bulk) {
      expect(() => replay(three, many(action, [id, 'unknown']))).toThrow('REFERENCE');
      expect(() => replay(three, many(action, [id, id]))).toThrow('DELTA');
      expect(() => replay(three, many(action, []))).toThrow('DELTA');
    }
  }
});

test('SDK cycle cleans up its own IDs, including on rejected edits, and refuses peer history', async () => {
  for (const failure of ['none', 'rejected', 'peer', 'receipt', 'occupied']) {
    let s = initial;
    const calls: string[] = [];
    const cycle = habitCycle({
      run: failure === 'occupied' ? 'Habit' : 'Synthetic',
      date,
      read: async (name: keyof typeof queries, args: object) =>
        JSON.parse(JSON.stringify(read(s, name, args))),
      write: async (name: keyof typeof commands, args: object) => {
        calls.push(name);
        if (name === 'update_habit' && failure === 'rejected') throw Error('REJECTED');
        const op = commands[name].prepare(s, { ...args, expectedSeq: calls.length });
        s = replay(s, op);
        if (failure === 'peer' && name === 'update_habit')
          s = replay(s, setHabit(s, op.entityId, '2024-03-01', 10));
        return failure === 'receipt' ? 'h' : op.entityId;
      },
    });
    if (failure === 'none') await cycle;
    else await expect(cycle).rejects.toThrow(
      failure === 'rejected' ? 'REJECTED' : failure === 'occupied' ? 'OCCUPIED' : 'OWNER',
    );
    if (failure === 'none' || failure === 'rejected') {
      expect(s).toEqual(initial);
      expect(calls.filter((name) => name === 'delete_habit')).toHaveLength(failure === 'none' ? 2 : 1);
    } else {
      expect(calls).not.toContain('delete_habit');
      if (failure === 'occupied') expect(calls).toEqual([]);
      if (failure === 'receipt') expect(calls).toEqual(['create_habit']);
    }
    expect(s.simpleCounter!.entities.h).toEqual(initial.simpleCounter!.entities.h);
  }
});
