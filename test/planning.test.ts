import { expect, test } from 'vitest';
import { apply, snapshot, validate, type State } from '../src/state';
import {
  applyPlanning,
  planForDay,
  reorderPlanner,
  setBacklog,
  setReminder,
  removeReminder,
} from '../src/planning';
import { fixture } from './examples';
function initial() {
  const s = snapshot.parse(fixture());
  s.tag.ids.push('TODAY');
  s.tag.entities.TODAY = { id: 'TODAY', title: 'Today', taskIds: [] };
  s.project.entities.INBOX_PROJECT.isEnableBacklog = true;
  return s;
}
function replay(s: State, op: ReturnType<typeof planForDay>) {
  const next = applyPlanning(s, op, op.payload);
  validate(next);
  return next;
}
test('future plan moves day membership and permits bounded day reorder', () => {
  const s = initial(),
    date = '2099-01-01';
  const op = planForDay(s, 't', date);
  expect(() => applyPlanning(s, op, { ...op.payload, entityChanges: [{}] })).toThrow('DELTA');
  expect(() => replay(s, { ...op, entityId: 'b' })).toThrow('REFERENCE');
  expect(() => planForDay(s, 't', '2099-02-29')).toThrow('INVALID_PARAMS');
  const next = replay(s, op);
  expect(next.task.entities.t.dueDay).toBe(date);
  expect(next.planner).toMatchObject({ days: { [date]: ['b', 't'] } });
  expect(JSON.stringify(next.planner).match(/"t"/g)).toHaveLength(1);
  expect(() => reorderPlanner(next, date, 1, 2)).toThrow('INVALID_PARAMS');
  const moved = replay(next, reorderPlanner(next, date, 1, 0));
  expect(moved.planner).toMatchObject({ days: { [date]: ['t', 'b'] } });
  expect(next.planner).toMatchObject({ days: { [date]: ['b', 't'] } });
});
test('backlog transfer preserves project, tags and planner', () => {
  const s = initial();
  const op = setBacklog(s, 't', true);
  expect(() => replay(s, { ...op, opType: 'UPD' })).toThrow('UNSUPPORTED');
  const next = replay(s, op);
  expect(next.project.entities.INBOX_PROJECT).toMatchObject({
    taskIds: [],
    backlogTaskIds: ['t', 'b'],
  });
  expect(() => setBacklog(next, 't', true)).toThrow('CONFLICT');
  expect(replay(next, setBacklog(next, 't', false))).toEqual(s);
  s.project.entities.INBOX_PROJECT.isEnableBacklog = false;
  expect(() => setBacklog(s, 't', true)).toThrow('CONFLICT');
});
test('reminder uses timed rescheduling and dismissal keeps the schedule', () => {
  const s = initial(),
    due = Date.UTC(2098, 1, 2, 12);
  expect(() => setReminder(s, 't', due)).toThrow('CONFLICT');
  const schedule = {
    actionType: '[Task Shared] scheduleTaskWithTime',
    entityType: 'TASK',
    opType: 'UPD',
    entityId: 't',
  };
  const timed = apply(s, schedule, {
    actionPayload: { task: s.task.entities.t, dueWithTime: due, isMoveToBacklog: false },
    entityChanges: [],
  });
  expect(() => setReminder(timed, 't', due + 1)).toThrow('INVALID_PARAMS');
  expect(() => removeReminder(timed, 't')).toThrow('CONFLICT');
  const op = setReminder(timed, 't', due - 60000);
  const next = apply(timed, op, op.payload);
  expect(next.task.entities.t).toMatchObject({ dueWithTime: due, remindAt: due - 60000 });
  expect(() => planForDay(next, 't', '2099-01-02')).toThrow('CONFLICT');
  const cleared = replay(next, removeReminder(next, 't'));
  expect(cleared.task.entities.t.remindAt).toBeUndefined();
  expect(cleared.task.entities.t.dueWithTime).toBe(due);
});
