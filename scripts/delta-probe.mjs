import { diagnose } from '../src/cli';

// Public GlobalConfigState keys in SP 20.4.0. Never echo arbitrary payload keys.
const sections = new Set([
  'appFeatures', 'localization', 'misc', 'tasks', 'shortSyntax', 'evaluation',
  'idle', 'takeABreak', 'pomodoro', 'flowtime', 'keyboard', 'localBackup',
  'sound', 'timeTracking', 'reminder', 'schedule', 'dominaMode', 'focusMode',
  'clipboardImages', 'sync', 'dailySummaryNote',
]);
let operation, check;
export function deltaOperation({ actionType, entityType, opType, schemaVersion }, payload) {
  const entity = DELTA_ENTITIES.includes(entityType) ? entityType : 'UNKNOWN';
  const known = DELTA_ACTIONS.includes(actionType) || (entity !== 'UNKNOWN' && actionType === `[${entity}] LWW Update`);
  operation = { action: known ? actionType : 'UNKNOWN', entity, opType, schemaVersion };
  if (entity === 'GLOBAL_CONFIG' && actionType === '[Global Config] Update Global Config Section') {
    const key = payload?.actionPayload?.sectionKey;
    operation.section = key === undefined ? 'MISSING' : sections.has(key) ? key : 'UNKNOWN';
  }
  check = undefined;
}

export function deltaSite(site, result) {
  const issue = result?.error?.issues[0];
  // Never serialize validator messages, unknown keys, dynamic path segments or input.
  const fields = ['actionPayload', 'entityChanges', 'task', 'changes', 'sectionCfg', 'sectionKey', 'ids'];
  check = {
    stage: site.startsWith('client.ts:') ? 'migration' : 'apply',
    site,
    reason: issue?.code ?? 'constraint',
    path: issue?.path.map(key => fields.includes(key) ? key : '*'),
  };
  return 'DELTA';
}

const { SP_SYNC_URL, SP_SYNC_TOKEN, SP_ENCRYPTION_PASSWORD } = process.env;
const { status, output } = await diagnose(['doctor'], {
  SP_SYNC_URL, SP_SYNC_TOKEN, SP_ENCRYPTION_PASSWORD, SP_MODE: 'read-only',
});
const code = output.code ?? 'OK';
console.log(JSON.stringify(code === 'DELTA' ? { code, ...operation, ...check } : { code }));
process.exitCode = status;
