import { afterEach, expect, test, vi } from 'vitest';
import { applyPlannerTransfer, plannerTransferTypes, transferPlannerTask } from '../src/planner-transfer';
import { snapshot, validate } from '../src/state';
import { fixture } from './examples';

const prevDay = '2099-01-01';
const newDay = '2099-01-02';
const today = '2098-12-31';
const transfer = '[Planner] Transfer Task';
const upsert = '[Planner] Upsert Planner Day';
const before = '[Planner] Move Before Task';
const meta = (actionType = transfer, entityId = 't') => ({
  actionType, entityType: 'PLANNER', opType: actionType === upsert ? 'UPD' : 'MOV',
  entityId, entityIds: [entityId],
});
const body = (actionPayload: object) => ({ actionPayload, entityChanges: [] });

function initial() {
  const s = snapshot.parse(fixture());
  s.tag.ids.push('TODAY');
  s.tag.entities.TODAY = { id: 'TODAY', title: 'Today', taskIds: [] };
  s.globalConfig = { misc: { startOfNextDayTime: '04:30' } };
  Object.assign(s.task.entities.t, {
    dueDay: prevDay, dueWithTime: null, remindAt: null, deadlineDay: '2099-01-07',
  });
  s.task.entities.b.dueDay = newDay;
  for (const [id, dueDay] of [['left', prevDay], ['right', newDay]]) {
    s.task.ids.push(id);
    s.task.entities[id] = { ...s.task.entities.b, id, dueDay };
    s.project.entities.INBOX_PROJECT.taskIds!.push(id);
  }
  const days: Record<string, string[]> = { [prevDay]: ['t', 'left'], [newDay]: ['b', 'right'] };
  return { ...s, planner: { days, addPlannedTasksDialogLastShown: today } };
}
afterEach(() => vi.restoreAllMocks());

test('Transfer Task captures the sender’s offset day and replays unchanged years later', () => {
  const s = initial();
  const now = vi.spyOn(Date, 'now').mockReturnValue(new Date(2099, 0, 1, 4, 29).getTime());
  const change = transferPlannerTask(s, 't', prevDay, newDay, 1);
  expect(plannerTransferTypes).toContain(change.actionType);
  expect(change).toStrictEqual({
    actionType: transfer, entityType: 'PLANNER', opType: 'MOV', entityId: 't',
    payload: body({ task: s.task.entities.t, prevDay, newDay, targetIndex: 1, today }),
  });
  now.mockReturnValue(new Date(2100, 0, 1).getTime());
  const next = applyPlannerTransfer(s, meta(), JSON.parse(JSON.stringify(change.payload)));
  const expected = initial();
  expected.planner.days = { [prevDay]: ['left'], [newDay]: ['b', 't', 'right'] };
  Object.assign(expected.task.entities.t, { dueDay: newDay, dueWithTime: undefined, remindAt: undefined });
  expect(next).toStrictEqual(expected);
  validate(next);
  expect(s).toStrictEqual(initial());
  expect(() => transferPlannerTask(s, 't', prevDay, newDay, 1)).toThrow('INVALID_PARAMS');
  expect(() => applyPlannerTransfer(next, meta(), change.payload)).toThrow('REFERENCE');
});

test('the first and append slots, an absent destination list and an emptied source are exact', () => {
  const s = initial();
  const first = transferPlannerTask(s, 't', prevDay, newDay, 0);
  const added = applyPlannerTransfer(s, first, first.payload);
  expect(added.planner).toMatchObject({ days: { [newDay]: ['t', 'b', 'right'] } });
  const last = transferPlannerTask(added, 'left', prevDay, newDay, 3);
  const moved = applyPlannerTransfer(added, last, last.payload);
  expect(moved.planner).toMatchObject({ days: { [prevDay]: [], [newDay]: ['t', 'b', 'right', 'left'] } });
  const date = '2099-03-01';
  const reverse = transferPlannerTask(moved, 'b', newDay, date, 0);
  const end = applyPlannerTransfer(moved, reverse, reverse.payload);
  expect(end.planner).toMatchObject({ days: { [newDay]: ['t', 'right', 'left'], [date]: ['b'] } });
  expect(end.project).toStrictEqual(s.project);
  validate(end);
});

test('outgoing writes reject stale, protected, timed and non-standalone tasks and invalid positions', () => {
  const s = initial();
  const send = () => transferPlannerTask(s, 't', prevDay, newDay, 1);
  for (const position of [-1, 0.1, 3, NaN, Infinity])
    expect(() => transferPlannerTask(s, 't', prevDay, newDay, position)).toThrow('INVALID_PARAMS');
  for (const date of ['2099-02-29', prevDay, '2000-02-29', 'ADD_TASK_PANEL'])
    expect(() => transferPlannerTask(s, 't', prevDay, date, 0)).toThrow('INVALID_PARAMS');
  expect(() => transferPlannerTask(s, 't', newDay, prevDay, 0)).toThrow('CONFLICT');
  expect(() => transferPlannerTask(s, 'missing', prevDay, newDay, 0)).toThrow('REFERENCE');
  expect(() => transferPlannerTask(s, 'constructor', prevDay, newDay, 0)).toThrow('INVALID_PARAMS');
  const task = s.task.entities.t;
  for (const patch of [
    { isDone: true }, { parentId: 'left' }, { subTaskIds: ['b'] }, { repeatCfgId: 'r' },
    { issueId: 'i' }, { issueProviderId: 'p' }, { issueType: 'GITHUB' }, { reminderId: 'old' },
  ]) {
    s.task.entities.t = { ...task, ...patch };
    expect(send).toThrow('UNSUPPORTED');
  }
  for (const patch of [{ dueWithTime: 42 }, { remindAt: 42 }, { dueDay: undefined }]) {
    s.task.entities.t = { ...task, ...patch };
    expect(send).toThrow('CONFLICT');
  }
  s.task.entities.t = { ...task, title: ' SP-TEST-marker' };
  expect(send).toThrow('FORBIDDEN');
  s.task.entities.t = task;
  s.project.entities.INBOX_PROJECT.isArchived = true;
  expect(send).toThrow('UNSUPPORTED');
  s.project.entities.INBOX_PROJECT.taskIds = [];
  expect(send).toThrow('REFERENCE');
});

test('strict action contracts bind PLANNER, operation kind, task ID, dates and TaskCopy links', () => {
  const s = initial();
  const task = s.task.entities.t;
  const a = { task, prevDay, newDay, today, targetIndex: 1 };
  for (const patch of [{ actionType: '[Planner] Unknown' }, { opType: 'UPD' }, { entityType: 'TASK' }])
    expect(() => applyPlannerTransfer(s, { ...meta(), ...patch }, body(a))).toThrow('UNSUPPORTED');
  for (const patch of [
    { entityId: prevDay }, { entityId: undefined }, { entityIds: [] },
    { entityIds: ['b'] }, { entityIds: ['t', 'b'] },
  ]) expect(() => applyPlannerTransfer(s, { ...meta(), ...patch }, body(a))).toThrow('REFERENCE');
  for (const invalid of [
    { ...body(a), entityChanges: [{}] }, { ...body(a), meta: {} },
    body({ ...a, targetIndex: 1.5 }), body({ ...a, targetIndex: -1 }), body({ ...a, targetTaskId: 'b' }),
    body({ ...a, today: undefined }), body({ ...a, newDay: '2099-02-29' }),
    body({ ...a, prevDay: 'OVERDUE' }), body({ ...a, task: { id: 't' } }),
    body({ ...a, task: { ...task, dueWithTime: 1 } }), body({ ...a, task: { ...task, remindAt: 1 } }),
  ]) expect(() => applyPlannerTransfer(s, meta(), invalid)).toThrow('DELTA');
  for (const patch of [{ newDay: prevDay }, { today: prevDay }, { newDay: today }, { targetIndex: 3 }])
    expect(() => applyPlannerTransfer(s, meta(), body({ ...a, ...patch }))).toThrow('INVALID_PARAMS');
  for (const patch of [
    { prevDay: newDay }, { task: { ...task, projectId: 'wrong' } }, { task: { ...task, dueDay: newDay } },
    { task: { ...task, parentId: 'b' } }, { task: { ...task, subTaskIds: ['right'] } },
  ]) expect(() => applyPlannerTransfer(s, meta(), body({ ...a, ...patch }))).toThrow('REFERENCE');
});

test('no implicit insertion, deduplication or index guessing in inconsistent day lists', () => {
  const s = initial();
  const send = () => transferPlannerTask(s, 't', prevDay, newDay, 1);
  for (const [date, list] of [
    [prevDay, ['left']], [prevDay, ['t', 'left', 't']], [newDay, ['b', 'right', 't']],
    [newDay, ['right', 'missing']], [newDay, ['left', 'right']], [newDay, ['b', 'b']],
    [newDay, ['b']], ['2099-02-01', ['t']], ['2099-02-01', ['right']],
  ] as const) {
    s.planner.days = { ...initial().planner.days, [date]: [...list] };
    expect(send).toThrow('REFERENCE');
  }
  s.planner.days = { invalid: [] };
  expect(send).toThrow('UNSUPPORTED');
  s.planner = initial().planner;
  s.tag.entities.TODAY.taskIds = ['t'];
  expect(send).toThrow('REFERENCE');
  delete s.tag.entities.TODAY;
  expect(send).toThrow('REFERENCE');
});

test('Upsert Planner Day creates or replaces only a complete order of that day', () => {
  expect(plannerTransferTypes).toContain(upsert);
  const s = initial();
  const op = meta(upsert, newDay);
  const apply = (taskIds: string[]) => applyPlannerTransfer(s, op, body({ day: newDay, taskIds }));
  const expected = initial();
  expected.planner.days[newDay] = ['right', 'b'];
  expect(apply(['right', 'b'])).toStrictEqual(expected);
  for (const ids of [[], ['b'], ['b', 'b'], ['b', 'right', 't'], ['b', 'right', 'unknown']])
    expect(() => apply(ids)).toThrow('REFERENCE');
  const payload = body({ day: newDay, taskIds: ['right', 'b'] });
  expect(() => applyPlannerTransfer(s, meta(upsert), payload)).toThrow('REFERENCE');
  expect(() => applyPlannerTransfer(s, { ...op, opType: 'MOV' }, payload)).toThrow('UNSUPPORTED');
  expect(() => applyPlannerTransfer(s, op, body({ ...payload.actionPayload, other: 1 }))).toThrow('DELTA');
  delete s.planner.days[newDay];
  expect(apply(['right', 'b'])).toStrictEqual(expected);
  expect(() => apply(['right'])).toThrow('REFERENCE');
  s.planner.days[newDay] = ['stale'];
  expect(() => apply(['right', 'b'])).toThrow('REFERENCE');
});

test('Move Before Task resolves the anchor after removing the source, also across days', () => {
  expect(plannerTransferTypes).toContain(before);
  const s = initial();
  const move = (id: string, toTaskId: string) =>
    applyPlannerTransfer(s, meta(before, id), body({ fromTask: s.task.entities[id], toTaskId }));
  expect(move('t', 'left').planner).toStrictEqual(s.planner);
  expect(move('left', 't').planner).toMatchObject({ days: { [prevDay]: ['left', 't'] } });
  const cross = move('t', 'right');
  expect(cross.planner).toMatchObject({ days: { [prevDay]: ['left'], [newDay]: ['b', 't', 'right'] } });
  expect(cross.task.entities.t.dueDay).toBe(newDay);
  expect(cross.task.entities.t.remindAt).toBeUndefined();
  expect(cross.tag).toStrictEqual(s.tag);
  validate(cross);
  expect(s).toStrictEqual(initial());
  for (const k of ['t', 'missing']) expect(() => move('t', k)).toThrow('REFERENCE');
  expect(() => move('t', '__proto__')).toThrow('DELTA');
  s.planner.days['2099-01-03'] = ['right'];
  expect(() => move('t', 'right')).toThrow('REFERENCE');
  delete s.planner.days['2099-01-03'];
  s.task.entities.right.dueWithTime = 123;
  expect(() => move('t', 'right')).toThrow('REFERENCE');
  s.task.entities.right.dueDay = null;
  expect(() => move('t', 'right')).toThrow('REFERENCE');
});
