import { expect, test } from 'vitest';
import { apply, snapshot, validate } from '../src/state';
import { removeTimeSpent, roundTimeSpent, updateWorklog } from '../src/worklog';
import { fixture } from './examples';

const date = '2026-03-01';
const state = snapshot.parse(fixture());
function replay(change: ReturnType<typeof updateWorklog>) {
  const next = apply(state, change, change.payload);
  validate(next);
  expect(state.task.entities.t.timeSpent).toBe(1250);
  return next.task.entities.t;
}

test('SP requires a distinct removal action even for a small correction', () => {
  const removal = removeTimeSpent(state, 't', date, 250);
  expect(removal.actionType).toBe('[Task] Remove time spent');
  expect(() => apply(state, { ...removal, entityId: 'b' }, removal.payload)).toThrow('REFERENCE');
  expect(() =>
    apply(
      state,
      { ...removal, actionType: '[TimeTracking] Sync time spent' },
      { actionPayload: { taskId: 't', date, duration: -250 }, entityChanges: [] },
    ),
  ).toThrow('RANGE');
  expect(replay(removeTimeSpent(state, 't', date, 250)).timeSpent).toBe(1000);
  const reset = updateWorklog(state, 't', date, 0);
  expect(reset.actionType).toBe('[Task Shared] updateTask');
  expect(replay(reset)).toMatchObject({timeSpent:0,timeSpentOnDay:{}});
  expect(replay(updateWorklog(state, 't', date, 5000)).timeSpent).toBe(5000);
  expect(replay(updateWorklog(state, 't', '2026-03-02', 900))).toMatchObject({
    timeSpent: 2150,
    timeSpentOnDay: { [date]: 1250, '2026-03-02': 900 },
  });
});

test('SP rounds whole minutes before rounding to the chosen interval', () => {
  const s = structuredClone(state);
  const t = s.task.entities.t;
  t.timeSpent = t.timeSpentOnDay![date] = 330000;
  for (const [interval, up, expected] of [
    ['5M', false, 300000],
    ['5M', true, 600000],
    ['QUARTER', false, 0],
    ['HALF', true, 1800000],
    ['HOUR', true, 3600000],
  ] as const) {
    const change = roundTimeSpent(s, 't', date, interval, up);
    expect(change.actionType).toBe('[Task] RoundTimeSpentForDay');
    expect(() => apply(s,{...change,entityIds:['t','b']},change.payload)).toThrow('REFERENCE');
    expect(() => apply(s,change,{...change.payload,entityChanges:[{}]})).toThrow('DELTA');
    const next = apply(s, change, change.payload);
    validate(next);
    expect(next.task.entities.t.timeSpent).toBe(expected);
  }
});

test('rounding a child preserves extra parent time and unrelated dates', () => {
  const s = structuredClone(state);
  const parent = s.task.entities.t;
  const child = s.task.entities.b;
  parent.subTaskIds = ['b'];
  child.parentId = parent.id;
  s.project.entities.INBOX_PROJECT.backlogTaskIds = [];
  child.timeSpent = child.timeSpentOnDay![date] = 330000;
  parent.timeSpentOnDay = { [date]: 390000, '2026-03-02': 1000 };
  parent.timeSpent = 391000;
  validate(s);
  const change = roundTimeSpent(s, 'b', date, '5M');
  expect(change.actionType).toBe('[Task Shared] updateTask');
  const next = apply(s, change, change.payload);
  validate(next);
  expect(next.task.entities.b.timeSpent).toBe(300000);
  expect(next.task.entities.t).toMatchObject({
    timeSpent:361000, timeSpentOnDay:{ [date]:360000, '2026-03-02':1000 },
  });
});

test('invalid inputs, overdrafts, no-ops and protected tasks fail before dispatch', () => {
  expect(() => removeTimeSpent(state, 't', date, 1251)).toThrow('RANGE');
  expect(() => removeTimeSpent(state, 't', date, -1)).toThrow('INVALID_PARAMS');
  expect(() => updateWorklog(state, 't', date, 1250)).toThrow('CONFLICT');
  expect(() => updateWorklog(state, 't', date, 86400001)).toThrow('INVALID_PARAMS');
  expect(() => updateWorklog(state, 't', '2026-02-29', 1)).toThrow('INVALID_PARAMS');
  expect(() => roundTimeSpent(state, 't', date, 'bad' as '5M')).toThrow('INVALID_PARAMS');
  expect(() => roundTimeSpent(state, 'a', date, '5M')).toThrow('NOT_FOUND');
  const s = structuredClone(state);
  s.task.entities.t.subTaskIds = ['b'];
  expect(() => updateWorklog(s, 't', date, 1)).toThrow('UNSUPPORTED');
  s.task.entities.t.title = 'SP-TEST-protected';
  expect(() => removeTimeSpent(s, 't', date, 1)).toThrow('FORBIDDEN');
});
