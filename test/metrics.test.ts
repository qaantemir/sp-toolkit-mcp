import { expect, test } from 'vitest';
import { commands, type Change } from '../src/commands';
import { queries } from '../src/queries';
import {
  applyMetric,
  createMetric,
  deleteMetric,
  getMetric,
  logFocusSession,
  metricTypes,
  updateMetric,
} from '../src/metrics';
import { apply, snapshot, validate, type State } from '../src/state';
import { fixture, group } from './examples';
import { metricCycle } from './metrics.mjs';

const id = '2028-02-29';
const other = { id: '2026-03-01', notes: 'Other day', private: 'MUST_NOT_LEAK' };
const initial = snapshot.parse({
  ...fixture(),
  metric: { ...group(other), __modelVersion: 1 },
});
const defaults = { id, focusSessions: [], reflections: [], remindTomorrow: false };
const add = createMetric(initial, id, { notes: 'Synthetic', impactOfWork: 2 });
const replay = (s: State, op: Change) => {
  expect(metricTypes).toContain(op.actionType);
  const next = apply(s, op, op.payload);
  validate(next);
  return next;
};
const remote = (s: State, actionType: string, actionPayload: object) =>
  apply(
    s,
    { actionType, entityType: 'METRIC', entityId: id, entityIds: [id], opType: 'UPD' },
    { actionPayload, entityChanges: [] },
  );

test('create, patch, append two sessions and delete only the confirmed day', () => {
  const row = { ...defaults, notes: 'Synthetic', impactOfWork: 2 };
  expect(getMetric(initial, id)).toEqual({ metric: null });
  expect(add).toEqual({
    actionType: '[Metric] Add Metric',
    opType: 'CRT',
    entityType: 'METRIC',
    entityId: id,
    payload: { actionPayload: { metric: row }, entityChanges: [] },
  });
  const created = replay(initial, add);
  const update = updateMetric(created, id, { energyCheckin: 3 });
  expect(update.payload.actionPayload).toEqual({ metric: { id, changes: { energyCheckin: 3 } } });
  const edited = replay(created, update);
  const session = logFocusSession(edited, id, 60000);
  expect(session.payload).toEqual({
    actionPayload: { day: id, duration: 60000 },
    entityChanges: [],
  });
  const one = replay(edited, session);
  const two = replay(one, logFocusSession(one, id, 60000));
  const expected = { ...row, energyCheckin: 3, focusSessions: [60000, 60000] };
  expect(getMetric(two, id)).toEqual({ metric: expected });
  expect(getMetric(created, id)).toEqual({ metric: row });
  expect(two.task).toBe(initial.task);
  expect(() => deleteMetric(two, id, row)).toThrow('CONFLICT');
  const deletion = deleteMetric(two, id, expected);
  expect(deletion.payload.actionPayload).toEqual({ id });
  expect(replay(two, deletion)).toEqual(initial);
  expect(() => replay(created, add)).toThrow('REFERENCE');
  expect(() => replay(initial, deletion)).toThrow('REFERENCE');
});

test('SP updates and focus logs can create missing days; upsert merges without injecting defaults', () => {
  const update = (s: State) =>
    remote(s, '[Metric] Update Metric', { metric: { id, changes: { focusSessions: [3500] } } });
  const focus = (s: State) => remote(s, '[Metric] Log Focus Session', { day: id, duration: 1000 });
  const upsert = (s: State, fields: object) =>
    remote(s, '[Metric] Upsert Metric', { metric: { id, ...fields } });
  expect(getMetric(update(initial), id).metric).toEqual({ ...defaults, focusSessions: [3500] });
  expect(getMetric(focus(initial), id).metric).toEqual({ ...defaults, focusSessions: [1000] });
  const sparse = upsert(initial, { energyCheckin: 1 });
  expect(getMetric(sparse, id).metric).toEqual({ id, energyCheckin: 1 });
  const edited = upsert(focus(sparse), { impactOfWork: 0, notes: null });
  expect(getMetric(update(edited), id).metric).toEqual({
    id,
    energyCheckin: 1,
    impactOfWork: 0,
    notes: null,
    focusSessions: [3500],
  });
});

test('reflection edits preserve creation time and refuse to truncate multiple entries', () => {
  const created = replay(initial, createMetric(initial, id, { reflection: '  first  ' }));
  const entries = getMetric(created, id).metric!.reflections!;
  expect(entries).toEqual([{ text: 'first', created: expect.any(Number) }]);
  const edit = updateMetric(created, id, { reflection: 'new' });
  expect(getMetric(replay(created, edit), id).metric!.reflections).toEqual([
    { text: 'new', created: entries[0].created },
  ]);
  const multiple = remote(created, '[Metric] Upsert Metric', {
    metric: { id, reflections: [...entries, ...entries] },
  });
  expect(() => updateMetric(multiple, id, { reflection: 'new' })).toThrow('UNSUPPORTED');
});

test('stored extra fields survive updates, stay private and block unconfirmed deletion', () => {
  const s = replay(initial, updateMetric(initial, other.id, { energyCheckin: 2 }));
  const { metric } = getMetric(s, other.id);
  expect(metric).toEqual({ id: other.id, notes: other.notes, energyCheckin: 2 });
  expect(s.metric).toEqual({ ...group({ ...other, energyCheckin: 2 }), __modelVersion: 1 });
  expect(() => deleteMetric(s, other.id, metric!)).toThrow('CONFLICT');
  expect(() => deleteMetric(s, other.id, other)).toThrow('INVALID_PARAMS');
});

test('reject invalid or empty writes, missing targets and occupied days', () => {
  expect(() => createMetric(initial, other.id, { notes: 'Taken' })).toThrow('CONFLICT');
  expect(() => updateMetric(initial, other.id, { notes: other.notes })).toThrow('CONFLICT');
  expect(() => updateMetric(initial, id, { impactOfWork: 1 })).toThrow('NOT_FOUND');
  expect(() => logFocusSession(initial, id, 1000)).toThrow('NOT_FOUND');
  expect(() => deleteMetric(initial, id, defaults)).toThrow('NOT_FOUND');
  for (const date of ['2026-02-29', 'constructor', '2026-01-01T00:00:00Z'])
    expect(() => getMetric(initial, date)).toThrow('INVALID_PARAMS');
  for (const fields of [
    {},
    { notes: undefined },
    { notes: 'x'.repeat(8193) },
    { reflection: ' ' },
    { impactOfWork: 0 },
    { impactOfWork: 5 },
    { energyCheckin: 1.5 },
    { energyCheckin: 4 },
    { notes: 'text', focusSessions: [] },
  ])
    expect(() => createMetric(initial, id, fields)).toThrow('INVALID_PARAMS');
  for (const duration of [0, 999, 1000.5, 86400001])
    expect(() => logFocusSession(initial, other.id, duration)).toThrow('INVALID_PARAMS');
});

test('reject missing or inconsistent snapshots and bound responses without truncating them', () => {
  expect(() => getMetric({ ...initial, metric: undefined }, id)).toThrow('MISSING_SLICE');
  for (const metric of [null, {}, group({ id: '2026-02-29' }), group({ id, energyCheckin: 9 })])
    expect(() => validate({ ...initial, metric })).toThrow('SNAPSHOT');
  for (const metric of [
    group(other, other),
    { ids: [], entities: { [id]: { id } } },
    { ids: [id], entities: { [id]: other } },
  ])
    expect(() => validate({ ...initial, metric })).toThrow('REFERENCE');
  const full = { ...initial, metric: group({ id, focusSessions: Array(1000).fill(1000) }) };
  expect(() => logFocusSession(full, id, 1000)).toThrow('RESULT_LIMIT');
  const long = { ...initial, metric: group({ id, notes: 'x'.repeat(8193) }) };
  expect(() => getMetric(long, id)).toThrow('RESULT_LIMIT');
});

test('only the exact action, metadata, footprint and payload shapes are accepted', () => {
  for (const override of [
    { entityType: 'TASK' },
    { opType: 'UPD' },
    { actionType: '[Metric] Unknown' },
  ])
    expect(() => applyMetric(initial, { ...add, ...override }, add.payload)).toThrow('UNSUPPORTED');
  for (const override of [
    { entityId: other.id },
    { entityIds: [other.id] },
    { entityIds: [id, other.id] },
    { entityIds: [] },
  ])
    expect(() => applyMetric(initial, { ...add, ...override }, add.payload)).toThrow('REFERENCE');
  expect(() => applyMetric(initial, add, { ...add.payload, entityChanges: [{}] })).toThrow('DELTA');
  expect(() => remote(initial, '[Metric] Update Metric', { day: id, duration: 1000 })).toThrow(
    'UNSUPPORTED',
  );
  expect(() =>
    remote(initial, '[Metric] Upsert Metric', { metric: { id, changes: { notes: 'x' } } }),
  ).toThrow('UNSUPPORTED');
  for (const changes of [
    {},
    { id: other.id },
    { unknown: true },
    { focusSessions: [-1] },
    { reflections: [{ text: 'x' }] },
  ])
    expect(() => remote(initial, '[Metric] Update Metric', { metric: { id, changes } })).toThrow(
      'DELTA',
    );
  for (const duration of [NaN, -1000, 0, 1, 1000.5])
    expect(() => remote(initial, '[Metric] Log Focus Session', { day: id, duration })).toThrow(
      'DELTA',
    );
  const max = { ...initial, metric: group({ id, focusSessions: [Number.MAX_SAFE_INTEGER] }) };
  expect(() => remote(max, '[Metric] Log Focus Session', { day: id, duration: 1000 })).toThrow(
    'RANGE',
  );
});

test('registered metric cycle restores the initial state, including after a rejected edit', async () => {
  expect(commands.delete_metric.destructive).toBe(true);
  for (const rejectEdit of [false, true]) {
    const cursor = {
      state: initial,
      seq: 1,
      receivedAt: 1,
      clock: { lab: 1 },
      seen: new Set<string>(),
    };
    const cycle = metricCycle({
      run: 'synthetic',
      read: async (name: keyof typeof queries, args: object) => {
        const q = queries[name];
        return q.execute(cursor, q.parse(args));
      },
      write: async (name: keyof typeof commands, args: object) => {
        if (rejectEdit && name === 'update_metric') throw Error('REJECTED');
        const op = commands[name].prepare(cursor.state, { expectedSeq: cursor.seq, ...args });
        cursor.state = replay(cursor.state, op);
        cursor.seq++;
        return op.entityId;
      },
    });
    if (rejectEdit) await expect(cycle).rejects.toThrow('REJECTED');
    else await cycle;
    expect(cursor.seq).toBe(rejectEdit ? 3 : 5);
    expect(cursor.state).toEqual(initial);
  }
});

test('cycle refuses occupied days, wrong creation receipts and peer edits before cleanup', async () => {
  for (const failure of ['occupied', 'receipt', 'peer']) {
    let metric: object | null = failure === 'occupied' ? other : null;
    const calls: string[] = [];
    const cycle = metricCycle({
      run: 'synthetic',
      read: async () => ({ metric }),
      write: async (name: string, args: { date: string; id: string }) => {
        calls.push(name);
        if (name === 'create_metric') {
          metric = { ...defaults, id: args.date, notes: 'synthetic', impactOfWork: 2 };
          return failure === 'receipt' ? other.id : args.date;
        }
        metric = { ...metric, notes: 'someone else' };
        return args.id;
      },
    });
    await expect(cycle).rejects.toThrow(failure === 'occupied' ? 'OCCUPIED' : 'OWNER');
    expect(calls).toEqual(
      failure === 'occupied'
        ? []
        : failure === 'receipt'
          ? ['create_metric']
          : ['create_metric', 'update_metric'],
    );
  }
});
