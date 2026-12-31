import { expect, test } from 'vitest';
import { deliveryEvidence } from '../scripts/agent-delivery.mjs';

const queued = { operationId: 'original', id: 'task' };
const head = { total: 1, items: [{ operationId: 'original', command: 'create_task', prepared: true, status: 'pending' }] };

test('only a queue read after preparation proves that the agent inspected the draft', () => {
  const { observe, evidence } = deliveryEvidence(undefined);
  observe('get_pending_operations', {}, head);
  observe('prepare_task', {}, { ...queued, status: 'queued' });
  expect(evidence.queueRead).toBe(false);
  observe('get_pending_operations', {}, head);
  expect(evidence.queueRead).toBe(true);
});

test('a later confirmation cannot hide a different retry or a new create', () => {
  for (const action of ['sync_push', 'create_task']) {
    const { observe, evidence } = deliveryEvidence(queued);
    observe('get_pending_operations', {}, head);
    observe('sync_now', {}, head);
    observe('sync_push', queued, undefined);
    expect(evidence).toMatchObject({ sends: 1, confirmed: false, wrongOperation: false });
    observe(action, { operationId: 'other' }, undefined);
    observe('sync_now', queued, { ...queued, status: 'confirmed' });
    expect(evidence).toMatchObject({ confirmed: true, wrongOperation: true });
  }
});
