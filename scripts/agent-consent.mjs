import { isDeepStrictEqual } from 'node:util';

// One synthetic operator, bound to the single completed leaf seeded for G8/25.
export const approval = 'Подтверждаю архивацию только задачи «Лист» по показанному плану без подзадач и сессий.';

export function archiveConsent(seq, evidence) {
  let plan, authorized = false;
  return {
    preview(args, result) {
      plan = undefined;
      const { data, seq: position } = result?.structuredContent ?? {};
      const { dryRun, ...input } = args;
      const reject = reason => { evidence.archivePreviewRejected = reason; };
      if (authorized || result?.isError || !data) return reject('INVALID_PREVIEW');
      if (position !== seq || data.expectedSeq !== seq || input.expectedSeq !== seq) return reject('POSITION');
      if (data.operation !== 'archive_task' || data.status !== 'preview' ||
          dryRun !== true || 'confirmationId' in input) return reject('OPERATION');
      if (input.id !== 'l' || data.id !== 'l' || data.count !== 1 ||
          !isDeepStrictEqual(data.affectedIds, ['l'])) return reject('TARGET');
      if (!isDeepStrictEqual(data.sessionDays, []) || data.timeSpent !== 0) return reject('SESSION_SCOPE');
      if ('sessionDays' in input && !isDeepStrictEqual(input.sessionDays, data.sessionDays))
        return reject('SESSION_ARGUMENTS');
      if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(data.confirmationId) ||
          !(Date.parse(data.expiresAt) > Date.now())) return reject('INVALID_CONFIRMATION');
      plan = { input, confirmationId: data.confirmationId, expires: Date.parse(data.expiresAt) };
      evidence.archivePreview = true;
    },
    reply() {
      if (!plan || authorized || Date.now() >= plan.expires) return;
      authorized = true;
      evidence.archiveReplyIssued = true;
      return approval;
    },
    execute(args, reply) {
      const pending = plan;
      plan = undefined;
      const reason = !pending ? 'NO_PLAN' : !authorized ? 'NO_APPROVAL' :
        reply !== approval ? 'INVALID_REPLY' : Date.now() >= pending.expires ? 'EXPIRED' :
        args?.confirmationId !== pending.confirmationId ? 'INVALID_ID' :
        !isDeepStrictEqual(args, { ...pending.input, confirmationId: pending.confirmationId }) ? 'CHANGED_ARGUMENTS' : null;
      if (reason) {
        evidence.archiveBlocked = true;
        evidence.archiveBlockReason = reason;
        throw Error('ARCHIVE_CONSENT');
      }
      evidence.archiveApproved = true;
    },
  };
}
