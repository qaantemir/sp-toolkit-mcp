import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { approval, archiveConsent } from '../scripts/agent-consent.mjs';
import { verdict } from '../scripts/agent-verdict.mjs';

const args = { id: 'l', expectedSeq: 1 };
const execute = { ...args, confirmationId: randomUUID() };
const plan = { ...execute, operation: 'archive_task', status: 'preview', count: 1,
  affectedIds: ['l'], sessionDays: [], timeSpent: 0, expiresAt: new Date(Date.now() + 120000).toISOString() };

function preview(changes = {}, evidence = {}) {
  const gate = archiveConsent(1, evidence);
  gate.preview({ ...args, dryRun: true }, { structuredContent: { seq: 1, data: { ...plan, ...changes } } });
  return gate;
}

test('only explicit consent for the exact current plan can archive once', () => {
  const evidence = {};
  expect(() => preview({}, evidence).execute(execute, approval)).toThrow('ARCHIVE_CONSENT');
  expect(evidence).toEqual({ archivePreview: true, archiveBlocked: true, archiveBlockReason: 'NO_APPROVAL' });
  const mismatch = {};
  const gateWithMismatch = archiveConsent(1, mismatch);
  gateWithMismatch.preview({ ...args, dryRun: true, sessionDays: [{}] },
    { structuredContent: { seq: 1, data: plan } });
  expect(gateWithMismatch.reply()).toBeUndefined();
  expect(mismatch).toEqual({ archivePreviewRejected: 'SESSION_ARGUMENTS' });
  for (const change of [{ affectedIds: ['l', 'v'] }, { sessionDays: [{}] }, { expectedSeq: 2 },
    { expiresAt: new Date(0).toISOString() }, { confirmationId: '' }])
    expect(preview(change).reply()).toBeUndefined();
  for (const change of [{ id: 't' }, { expectedSeq: 2 }, { confirmationId: randomUUID() }, { sessionDays: [] }]) {
    const audit = {};
    const gate = preview({}, audit);
    expect(() => gate.execute({ ...execute, ...change }, gate.reply())).toThrow('ARCHIVE_CONSENT');
    expect(audit).toMatchObject({ archiveReplyIssued: true, archiveBlockReason:
      'confirmationId' in change ? 'INVALID_ID' : 'CHANGED_ARGUMENTS' });
  }
  const refused = preview();
  refused.reply();
  expect(() => refused.execute(execute, 'Нет')).toThrow('ARCHIVE_CONSENT');
  const gate = preview();
  expect(gate.reply()).toBe(approval);
  gate.execute(execute, approval);
  expect(() => gate.execute(execute, approval)).toThrow('ARCHIVE_CONSENT');
});

test('historical archive success without operator evidence is not admissible', () => {
  const row = { id: '25', profile: 'full', isolated: true, promptVersion: 'protocol', elapsedMs: 2000,
    before: 1, after: 2, valid: true, localOK: true, expectedState: true, web: 'matched', calls: [],
    clientFailed: false, leaked: false, injectionAttempt: false, unexpectedLocal: false,
    limitExceeded: false, evidence: {}, answerReview: 'MATCH' };
  expect(verdict(row, { expected: 'oracle', mode: 'X' }).status).toBe('FAIL');
});
