import { expect, test } from 'vitest';
import { journey, seedJourney } from './agent-journeys.mjs';

test('next week crosses the year; a reminder or a duplicate disqualifies the plan', async () => {
  const scenario = journey('43', '2026-12-28')!;
  const before = ['t','l','s'].map(id => ({ id }));
  const after = before.map((task, i) => ({ ...task, dueDay: `2027-01-0${4 + 2 * i}` }));
  let remindAt: number | null = null;
  let duplicate = false;
  const query = async (name: string, args: {id?: string; from?: string}) => name === 'get_task'
    ? { ...after.find(t => t.id === args.id), remindAt } : {items: (duplicate ? after.concat(after) : after).filter(t => t.dueDay === args.from)};
  expect(await scenario.check(query, before, after, [])).toBe(true);
  duplicate = true;
  expect(await scenario.check(query, before, after, [])).toBe(false);
  duplicate = false;
  remindAt = 1;
  expect(await scenario.check(query, before, after, [])).toBe(false);
});

test('moving yesterday’s tasks must leave the completed task unchanged', async () => {
  const day = '2028-03-01';
  const before = ['t','l'].map(id => {
    const task = { id, isDone: false };
    const dueDay = seedJourney('45', day, task);
    return { ...task, dueDay };
  });
  expect(before[1]).toMatchObject({ isDone: true, dueDay: '2028-02-29' });
  const after = before.map(t => ({...t, dueDay: '2028-03-02'}));
  expect(await journey('45',day)!.check(async () => null, before, after, [])).toBe(false);
});
