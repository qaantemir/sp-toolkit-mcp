import { expect, test, vi } from 'vitest';
import { confirmations } from '../src/confirmation';
import { callOwned } from '../scripts/mcp.mjs';

const request = { id: 'target', expectedSeq: 4, title: 'Synthetic' };
const preview = { ...request, dryRun: true };
const data = { affectedIds: ['target','child'] };

test.each([
  ['delete_task', { expectedSeq: 5 }],
  ['delete_task', { affectedIds: ['child'] }],
  ['archive_task', { sessionDays: [{ date: '2026-01-01' }] }],
  ['batch_delete_tasks', { affectedIds: ['child', 'target'] }],
  ['batch_delete_tasks', { affectedIds: ['target', 'target'] }],
] as const)('test harness rejects a mismatched %s preview before sending', async (name, change) => {
  const plan = { ...data, operation: name, status: 'preview', expectedSeq: 4, confirmationId: crypto.randomUUID(), ...change };
  const callTool = vi.fn(async () => ({
    structuredContent: { seq: 4, data: { ...plan, count: plan.affectedIds.length } },
  }));
  const args = { ...request, items: [{ id: 'target' }, { id: 'child' }] };
  await expect(callOwned({ callTool }, { name, arguments: args }, new Set(data.affectedIds))).rejects.toThrow('PLAN_SCOPE');
  expect(callTool).toHaveBeenCalledTimes(1);
});

test.each(['delete_task','archive_task','delete_project','delete_tag','delete_menu_folder',
  'delete_recurrence','batch_delete_tasks'])('%s plan is single-use and session bound', name => {
  const session = confirmations();
  expect(() => session.check(name, request, 4, 'root')).toThrow('CONFIRMATION_REQUIRED');
  const plan = session.issue(name, preview, data, 'root') as { confirmationId: string };
  expect(plan).toMatchObject({ operation: name, count: 2, expectedSeq: 4 });
  const args = { ...request, confirmationId: plan.confirmationId };
  expect(() => confirmations().check(name, args, 4, 'root')).toThrow('CONFIRMATION_REQUIRED');
  expect(session.check(name, args, 4, 'root')).toEqual(request);
  expect(() => session.check(name, args, 4, 'root')).toThrow('CONFIRMATION_REQUIRED');
});

test('changed parameters, operation, journal, position or expired confirmation cannot execute', () => {
  const session = confirmations();
  function prepare() {
    const plan = session.issue('delete_task', preview, data, 'root') as { confirmationId: string };
    return { ...request, confirmationId: plan.confirmationId };
  }
  for (const change of [{ id: 'another' }, { title: 'different' }, { children: [] }])
    expect(() => session.check('delete_task', { ...prepare(), ...change }, 4, 'root')).toThrow('CONFIRMATION_REQUIRED');
  expect(() => session.check('delete_tag', prepare(), 4, 'root')).toThrow('CONFIRMATION_REQUIRED');
  expect(() => session.check('delete_task', prepare(), 4, 'replacement')).toThrow('CONFIRMATION_REQUIRED');
  expect(() => session.check('delete_task', prepare(), 5, 'root')).toThrow('CONFIRMATION_REQUIRED');
  const old = prepare();
  prepare();
  expect(() => session.check('delete_task', old, 4, 'root')).toThrow('CONFIRMATION_REQUIRED');
  const expired = prepare();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 120001);
  try {
    expect(() => session.check('delete_task', expired, 4, 'root')).toThrow('CONFIRMATION_REQUIRED');
  } finally { clock.mockRestore(); }
});
