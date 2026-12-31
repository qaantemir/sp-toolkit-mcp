import { expect, test, vi } from 'vitest';
import { commands, type Change } from '../src/commands';
import { apply, snapshot, validate, type State } from '../src/state';
import { extendedExamples, fixture, writeExamples } from './examples';

function replay(state: State, change: Change) {
  const next = apply(state, change, change.payload);
  validate(next);
  return next;
}

test('reopen_task clears only the parent completion, keeping child time and completion intact', () => {
  const state = snapshot.parse(fixture());
  state.project.entities.INBOX_PROJECT.backlogTaskIds = [];
  Object.assign(state.task.entities.t, { subTaskIds: ['b'], isDone: true, doneOn: 200 });
  Object.assign(state.task.entities.b, { parentId: 't', isDone: true, doneOn: 100 });
  validate(state);
  const next = replay(state, commands.reopen_task.prepare(state, writeExamples.reopen_task));
  expect(next.task.entities.t).toMatchObject({ isDone: false, subTaskIds: ['b'], timeSpent: 1250 });
  expect(next.task.entities.t.doneOn).toBeUndefined();
  expect(next.task.entities.b).toEqual(state.task.entities.b);
  expect(() => commands.reopen_task.prepare(next, writeExamples.reopen_task)).toThrow('CONFLICT');
  expect(() => commands.add_time_spent.prepare(next, writeExamples.add_time_spent)).toThrow('UNSUPPORTED');
  expect(next.task.entities.t.timeSpentOnDay).toEqual({ '2026-03-01': 1250 });
});

function calendar() {
  const state = snapshot.parse(fixture());
  state.tag.ids.push('TODAY');
  state.tag.entities.TODAY = { id: 'TODAY', title: 'Today', taskIds: [] };
  const add = commands.create_task.prepare(state, writeExamples.create_task);
  return { state: replay(state, add), id: add.entityId };
}

test('reschedule_task moves a timed slot, refusing to silently replace an existing reminder', () => {
  const { state, id } = calendar();
  const first = { ...writeExamples.schedule_task, id };
  const later = { ...extendedExamples.reschedule_task, id };
  const timed = replay(state, commands.schedule_task.prepare(state, first));
  expect(() => commands.schedule_task.prepare(timed, later)).toThrow('CONFLICT');
  const reminder = { ...extendedExamples.set_reminder, id };
  const alerted = replay(timed, commands.set_reminder.prepare(timed, reminder));
  expect(() => commands.reschedule_task.prepare(alerted, later)).toThrow('CONFLICT');
  expect(alerted.task.entities[id]).toMatchObject({ dueWithTime: first.dueWithTime, remindAt: reminder.remindAt });
  const moved = replay(timed, commands.reschedule_task.prepare(timed, later));
  expect(moved.task.entities[id].dueWithTime).toBe(later.dueWithTime);
  expect(moved.task.entities[id].dueDay).toBeUndefined();
  expect(moved.task.entities[id].remindAt).toBeUndefined();
  expect(moved.project).toEqual(state.project);
  expect(moved.planner).toEqual(state.planner);
  expect(() => commands.unschedule_task.prepare(state, { ...writeExamples.unschedule_task, id })).toThrow('CONFLICT');
});

test('Today uses the logical day before 04:30 and preserves the other task and its regular tag', ({ onTestFinished }) => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 2, 2, 4, 29).getTime());
  onTestFinished(() => clock.mockRestore());
  const { state, id } = calendar();
  state.globalConfig!.misc!.startOfNextDayTime = '04:30';
  state.tag.entities.TODAY.taskIds = ['t'];
  const plan = { ...extendedExamples.plan_for_today, id };
  const today = replay(state, commands.plan_for_today.prepare(state, plan));
  expect(today.task.entities[id].dueDay).toBe('2026-03-01');
  expect(today.tag.entities.TODAY.taskIds).toEqual([id, 't']);
  expect(today.task.entities[id].tagIds).toEqual([]);
  expect(() => commands.plan_for_today.prepare(today, plan)).toThrow('UNSUPPORTED');
  const remove = { ...extendedExamples.remove_from_today, id };
  const cleared = replay(today, commands.remove_from_today.prepare(today, remove));
  expect(cleared.task.entities[id].dueDay).toBeUndefined();
  expect(cleared.tag).toEqual(state.tag);
  expect(cleared.task.entities.t).toEqual(state.task.entities.t);
  expect(cleared.project).toEqual(state.project);
  clock.mockReturnValue(new Date(2026, 2, 2, 4, 30).getTime());
  expect(() => commands.remove_from_today.prepare(today, remove)).toThrow('UNSUPPORTED');
  expect(today.tag.entities.TODAY.taskIds).toEqual([id, 't']);
});

test.each([
  ['create_note', { ...writeExamples.create_note, projectId: 'missing' }, 'REFERENCE'],
  ['move_note', extendedExamples.move_note, 'REFERENCE'],
  ['move_task', { ...extendedExamples.move_task, targetProjectId: 'INBOX_PROJECT' }, 'REFERENCE'],
  ['rename_menu_folder', { ...extendedExamples.rename_menu_folder, id: 'g' }, 'REFERENCE'],
  ['remove_from_backlog', extendedExamples.remove_from_backlog, 'CONFLICT'],
  ['remove_deadline', extendedExamples.remove_deadline, 'CONFLICT'],
] as const)('%s rejects an invalid relationship without changing either side', (name, input, code) => {
  const state = snapshot.parse(fixture());
  state.project.ids.push('p');
  state.project.entities.p = { id: 'p', title: 'Target', taskIds: [], backlogTaskIds: [], noteIds: [] };
  state.note!.entities.n.isLock = true;
  state.menuTree = { projectTree: [], tagTree: [{ k: 't', id: 'g' }] };
  validate(state);
  const before = structuredClone(state);
  expect(() => commands[name].prepare(state, input)).toThrow(code);
  expect(state).toStrictEqual(before);
});
