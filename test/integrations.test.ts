import { expect, test } from 'vitest';
import { commands } from '../src/commands';
import {
  applyIntegration,
  integrationTypes,
  issueProviderRows,
  legacyReminderRows,
  pluginMetadataRows,
  pluginUserDataSummary,
  reminderRows,
  validateIntegrations,
} from '../src/integrations';
import { queries } from '../src/queries';
import { apply, snapshot, validate, type State } from '../src/state';
import { fixture, group } from './examples';

const hidden = 'MUST_NOT_LEAK';
const provider = {
  id: 'source',
  issueProviderKey: 'plugin:custom-tool',
  pluginId: 'custom-tool',
  pluginConfig: { private: hidden },
  isEnabled: true,
  defaultProjectId: 'INBOX_PROJECT',
  defaultTagIds: ['g'],
};
const keyed = `doc-mode:doc:${hidden}`;
const initial = () => snapshot.parse({
  ...fixture(),
  issueProvider: {
    ...group(
      { ...provider, id: 'first', pinnedSearch: hidden },
      { ...provider, id: 'second', pinnedSearch: null },
    ),
    private: hidden,
  },
  pluginMetadata: [
    { id: 'doc-mode', isEnabled: false, private: hidden },
    { id: 'other', isEnabled: true },
  ],
  pluginUserData: [
    { id: 'doc-mode', data: hidden },
    { id: keyed, data: hidden },
    { id: 'other:key', data: '' },
  ],
  reminders: [
    { id: 'legacy', type: 'NOTE', relatedId: 'n', remindAt: 12, title: hidden, recurringConfig: { private: hidden } },
  ],
});

function operation(actionType: string, entityType: string, opType: string, ...entityIds: string[]) {
  return { actionType, entityType, opType, entityId: entityIds[0], entityIds };
}
const add = operation('[IssueProvider/API] Add IssueProvider', 'ISSUE_PROVIDER', 'CRT', 'source');
const update = operation('[IssueProvider/API] Update IssueProvider', 'ISSUE_PROVIDER', 'UPD', 'first');
const sort = operation('[IssueProvider/API] Sort IssueProviders First', 'ISSUE_PROVIDER', 'MOV', 'second', 'first');
const remove = operation('[Task Shared] deleteIssueProvider', 'ISSUE_PROVIDER', 'DEL', 'first');
const bulk = operation('[Task Shared] deleteIssueProviders', 'ISSUE_PROVIDER', 'DEL', 'first', 'second');
const enable = operation('[Plugin] Upsert Metadata', 'PLUGIN_METADATA', 'UPD', 'doc-mode');
const forget = operation('[Plugin] Delete Metadata', 'PLUGIN_METADATA', 'DEL', 'doc-mode');
const persist = operation('[Plugin] Upsert User Data', 'PLUGIN_USER_DATA', 'UPD', keyed);
const erase = operation('[Plugin] Delete User Data', 'PLUGIN_USER_DATA', 'DEL', keyed);
const clear = operation('[Task Shared] clearDeadlineReminder', 'TASK', 'UPD', 't');
const deletion = { issueProviderId: 'first', taskIdsToUnlink: [] };
const replay = (s: State, op: typeof add, actionPayload: object) =>
  apply(s, op, { actionPayload, entityChanges: [] });

test('public views contain only headers, counts and timestamps; plugin storage keys are private', () => {
  const s = initial();
  validateIntegrations(s);
  expect(issueProviderRows(s)).toEqual([
    { id: 'first', issueProviderKey: 'PLUGIN', isEnabled: true },
    { id: 'second', issueProviderKey: 'PLUGIN', isEnabled: true },
  ]);
  expect(pluginMetadataRows(s)).toEqual([
    { id: 'doc-mode', isEnabled: false },
    { id: 'other', isEnabled: true },
  ]);
  expect(pluginUserDataSummary(s)).toEqual({ entries: 3, plugins: 2 });
  expect(legacyReminderRows(s)).toEqual([
    { id: 'legacy', type: 'NOTE', relatedId: 'n', remindAt: 12 },
  ]);
  expect(reminderRows(s)).toEqual([]);
  const neverRead = { get() { throw Error('private field read'); }, enumerable: true };
  const source = Object.defineProperty({ ...provider }, 'pluginConfig', neverRead);
  const entry = Object.defineProperty({ id: keyed }, 'data', neverRead);
  const legacy = Object.defineProperty({ id: 'legacy', type: 'TASK', relatedId: 't', remindAt: 4 }, 'recurringConfig', neverRead);
  expect(issueProviderRows({ ...s, issueProvider: group(source) })).toHaveLength(1);
  expect(pluginUserDataSummary({ ...s, pluginUserData: [entry] })).toEqual({ entries: 1, plugins: 1 });
  expect(legacyReminderRows({ ...s, reminders: [legacy] })).toHaveLength(1);
});

test('credential-shaped identifiers never reach the public headers', () => {
  const s = initial();
  for (const id of ['glpat-' + 'a'.repeat(20), 'x-GLPAT-synthetic', 'accessToken_private']) {
    expect(() => issueProviderRows({ ...s, issueProvider: group({ ...provider, id }) })).toThrow('SNAPSHOT');
    expect(() => pluginMetadataRows({ ...s, pluginMetadata: [{ id, isEnabled: true }] })).toThrow('SNAPSHOT');
    expect(() => legacyReminderRows({ ...s, reminders: [{ id, relatedId:'t', type:'TASK', remindAt:1 }] })).toThrow('SNAPSHOT');
  }
});

test('public queries page the projected state after replay and reject private lookup parameters', () => {
  const state = replay(initial(), enable, { pluginMetadata: { id: 'doc-mode', isEnabled: true } });
  validate(state);
  const c = { state, seq: 2, receivedAt: 10, clock: { lab: 2 }, seen: new Set<string>() };
  for (const q of [queries.list_plugins, queries.list_issue_providers, queries.list_legacy_reminders, queries.list_reminders, queries.get_plugin_storage_stats]) {
    expect(() => q.parse({ key: keyed })).toThrow('INVALID_PARAMS');
    expect(JSON.stringify(q.execute(c, q.parse({})))).not.toContain(hidden);
  }
  const q = queries.list_plugins;
  expect(q.execute(c, q.parse({ limit: 1 }))).toEqual({
    items: [{ id: 'doc-mode', isEnabled: true }], total: 2, offset: 0,
  });
  expect(queries.get_plugin_storage_stats.execute(c, {})).toEqual({ entries: 3, plugins: 2 });
});

test('provider adapter appends, applies only common fields and sorts a subset before the unchanged tail', () => {
  const s = initial();
  const created = replay(s, add, { issueProvider: provider });
  const changes = { isEnabled: false, defaultProjectId: false, defaultTagIds: [], pinnedSearch: null };
  const edited = replay(created, update, { issueProvider: { id: 'first', changes } });
  const sorted = replay(edited, sort, { ids: ['second', 'first'] });
  expect(issueProviderRows(sorted)).toEqual([
    { id: 'second', issueProviderKey: 'PLUGIN', isEnabled: true },
    { id: 'first', issueProviderKey: 'PLUGIN', isEnabled: false },
    { id: 'source', issueProviderKey: 'PLUGIN', isEnabled: true },
  ]);
  expect(sorted.issueProvider).toMatchObject({
    private: hidden,
    entities: { first: { ...provider, id: 'first', ...changes }, source: provider },
  });
  expect(sorted.task).toBe(s.task);
  expect(s).toEqual(initial());
  const single = { ...sort, entityId: 'source', entityIds: ['source'] };
  expect(issueProviderRows(replay(edited, single, { ids: ['source'] })).map(({ id }) => id))
    .toEqual(['source', 'first', 'second']);
  expect(() => applyIntegration(edited, { ...single, entityIds: undefined }, {
    actionPayload: { ids: ['source'] }, entityChanges: [],
  })).toThrow('REFERENCE');
  expect(() => replay(created, add, { issueProvider: provider })).toThrow('REFERENCE');
  expect(() => replay(s, { ...sort, entityIds: ['second', 'absent'] }, { ids: ['second', 'absent'] })).toThrow('REFERENCE');
  const jira = { id: 'first', issueProviderKey: 'JIRA', isEnabled: true };
  const pinned = replay({ ...s, issueProvider: group(jira) }, update, {
    issueProvider: { id: jira.id, changes: { pinnedSearch: hidden } },
  });
  expect(issueProviderRows(pinned)).toEqual([jira]);
  expect(pinned.issueProvider).toEqual(group({ ...jira, pinnedSearch: hidden }));
});

test('refuse provider replacement, arbitrary patches, ambiguous migration and dangling references', () => {
  const s = initial();
  for (const changes of [{}, { id: 'second' }, { issueProviderKey: 'JIRA' }, { isEnabled: 'yes' },
    { pluginConfig: {} }, { token: hidden }, { defaultTagIds: ['g', 'g'] }])
    expect(() => replay(s, update, { issueProvider: { id: 'first', changes } })).toThrow('DELTA');
  for (const changes of [{ defaultProjectId: 'absent' }, { defaultTagIds: ['absent'] }]) {
    expect(() => replay(s, update, { issueProvider: { id: 'first', changes } })).toThrow('REFERENCE');
    expect(() => replay(s, add, { issueProvider: { ...provider, ...changes } })).toThrow('REFERENCE');
  }
  for (const patch of [{ pluginId: 'other' }, { pluginConfig: null }, { pluginConfig: [] }, { unknown: hidden }])
    expect(() => replay(s, add, { issueProvider: { ...provider, ...patch } })).toThrow('DELTA');
  const legacy = { ...s, issueProvider: group({ id: 'first', issueProviderKey: 'GITHUB', isEnabled: true }) };
  expect(issueProviderRows(legacy)).toEqual([{ id: 'first', issueProviderKey: 'GITHUB', isEnabled: true }]);
  expect(() => replay(legacy, update, { issueProvider: { id: 'first', changes: { isEnabled: false } } })).toThrow('UNSUPPORTED');
  const github = { ...provider, issueProviderKey: 'GITHUB', pluginId: 'github-issue-provider' };
  expect(issueProviderRows(replay(s, add, { issueProvider: github }))[2].issueProviderKey).toBe('GITHUB');
  expect(() => replay(s, add, { issueProvider: { ...github, pluginId: 'other' } })).toThrow('DELTA');
  expect(() => replay(s, { ...sort, entityIds: ['first', 'second'] }, { ids: ['second', 'first'] })).toThrow('REFERENCE');
  expect(() => replay(s, sort, { ids: ['second', 'second'] })).toThrow('DELTA');
});

test('only unlinked provider deletion: stale empty unlink lists must not bypass either archive or active tasks', () => {
  const s = initial();
  const both = { ids: ['first', 'second'], taskIdsToUnlink: [] };
  expect(issueProviderRows(replay(s, remove, deletion)).map((row) => row.id)).toEqual(['second']);
  expect(issueProviderRows(replay(s, bulk, both))).toEqual([]);
  expect(() => replay(s, remove, { ...deletion, taskIdsToUnlink: ['t'] })).toThrow('DELTA');
  expect(() => replay({ ...s, archiveOld: undefined }, bulk, both)).toThrow('MISSING_SLICE');
  const linked = { ...s.task.entities.t, issueProviderId: 'first', issueId: hidden };
  for (const location of ['task', 'archiveOld', 'archiveYoung'] as const) {
    const state = initial();
    if (location === 'task') state.task.entities.t = linked;
    else state[location]!.task = group({ ...linked, id: 'archived' });
    expect(() => replay(state, remove, deletion)).toThrow('UNSUPPORTED');
    expect(() => replay(state, bulk, both)).toThrow('UNSUPPORTED');
  }
});

test('plugin upserts replace one whole entry or append; deletes never sweep keys or cross slices', () => {
  const s = initial();
  const enabled = replay(s, enable, { pluginMetadata: { id: 'doc-mode', isEnabled: true } });
  expect(enabled.pluginMetadata).toEqual([
    { id: 'doc-mode', isEnabled: true },
    { id: 'other', isEnabled: true },
  ]);
  const updated = replay(enabled, persist, { pluginUserData: { id: keyed, data: 'opaque' } });
  expect(updated.pluginUserData).toEqual([
    { id: 'doc-mode', data: hidden },
    { id: keyed, data: 'opaque' },
    { id: 'other:key', data: '' },
  ]);
  const erased = replay(updated, erase, { pluginId: keyed });
  const removed = replay(erased, forget, { pluginId: 'doc-mode' });
  expect(removed.pluginMetadata).toEqual([{ id: 'other', isEnabled: true }]);
  expect(removed.pluginUserData).toEqual([{ id: 'doc-mode', data: hidden }, { id: 'other:key', data: '' }]);
  expect(() => replay(removed, erase, { pluginId: keyed })).toThrow('REFERENCE');
  expect(() => replay(removed, forget, { pluginId: 'doc-mode' })).toThrow('REFERENCE');
  const again = replay(removed, enable, { pluginMetadata: { id: 'doc-mode', isEnabled: false } });
  const appended = replay(again, persist, { pluginUserData: { id: keyed, data: '' } });
  expect(pluginMetadataRows(appended).map(({ id }) => id)).toEqual(['other', 'doc-mode']);
  expect(pluginUserDataSummary(appended)).toEqual({ plugins: 2, entries: 3 });
  expect(s).toEqual(initial());
});

test('active schedule and deadline entries match the SP selectors; clearing one leaves the deadline and legacy data intact', () => {
  const s = initial();
  Object.assign(s.task.entities.t, { remindAt: 0, deadlineWithTime: 30, deadlineRemindAt: 15 });
  Object.assign(s.task.entities.b, { remindAt: 8, deadlineRemindAt: 9 });
  const schedule = { taskId: 't', kind: 'schedule', remindAt: 0 };
  const deadline = { taskId: 't', kind: 'deadline', remindAt: 15 };
  expect(reminderRows(s)).toEqual([
    schedule, { taskId: 'b', kind: 'schedule', remindAt: 8 },
    deadline, { taskId: 'b', kind: 'deadline', remindAt: 9 },
  ]);
  s.task.entities.b.isDone = true;
  expect(reminderRows(s)).toEqual([schedule, deadline]);
  const target = { id: 't', expectedSeq: 1 };
  const op = commands.clear_deadline_reminder.prepare(s, target);
  const next = apply(s, op, op.payload);
  validate(next);
  expect(reminderRows(next)).toEqual([schedule]);
  expect(next.task.entities.t.deadlineWithTime).toBe(30);
  expect(next.reminders).toBe(s.reminders);
  expect(() => commands.clear_deadline_reminder.prepare(next, target)).toThrow('CONFLICT');
  expect(() => replay(next, clear, { taskId: 't' })).toThrow('REFERENCE');
  s.project.entities.INBOX_PROJECT.isArchived = true;
  expect(reminderRows(s)).toEqual([]);
  expect(() => replay(s, operation('[Reminder] Add', 'REMINDER', 'CRT', 'legacy'), {})).toThrow('UNSUPPORTED');
});

test('missing slices, colliding IDs, wrong adapter index, untrusted identifiers and malformed data fail closed', () => {
  const s = initial();
  expect(() => issueProviderRows({ ...s, issueProvider: undefined })).toThrow('MISSING_SLICE');
  expect(() => pluginMetadataRows({ ...s, pluginMetadata: undefined })).toThrow('MISSING_SLICE');
  expect(() => pluginUserDataSummary({ ...s, pluginUserData: undefined })).toThrow('MISSING_SLICE');
  expect(() => legacyReminderRows({ ...s, reminders: undefined })).toThrow('MISSING_SLICE');
  for (const k of ['issueProvider', 'pluginMetadata', 'pluginUserData', 'reminders'])
    expect(() => validateIntegrations({ ...s, [k]: null })).toThrow('SNAPSHOT');
  for (const id of ['__proto__', 'prototype', 'constructor', 'plugin:key', '../private', 'host://private', 'token-private', 'x'.repeat(256)])
    expect(() => pluginMetadataRows({ ...s, pluginMetadata: [{ id, isEnabled: true }] })).toThrow('SNAPSHOT');
  for (const id of [':key', 'custom-tool:', 'constructor:key'])
    expect(() => pluginUserDataSummary({ ...s, pluginUserData: [{ id, data: '' }] })).toThrow('SNAPSHOT');
  expect(() => validateIntegrations({ ...s, pluginUserData: [{ id: 'p', data: {} }] })).toThrow('SNAPSHOT');
  expect(() => issueProviderRows({ ...s, issueProvider: { ...group(provider), ids: ['other'] } })).toThrow('REFERENCE');
  const row = { id: 'p', isEnabled: true };
  expect(() => pluginMetadataRows({ ...s, pluginMetadata: [row, row] })).toThrow('REFERENCE');
  s.task.entities.t.issueProviderId = 'absent';
  expect(() => validateIntegrations(s)).toThrow('REFERENCE');
  expect(() => validateIntegrations({ ...s, issueProvider: undefined })).toThrow('MISSING_SLICE');
});

test('every allowlisted creator checks plaintext metadata against the exact payload and rejects side changes', () => {
  const s = initial();
  s.task.entities.t.deadlineRemindAt = 42;
  const cases: [typeof add, object][] = [
    [add, { issueProvider: provider }],
    [update, { issueProvider: { id: 'first', changes: { isEnabled: false } } }],
    [sort, { ids: sort.entityIds }],
    [remove, deletion],
    [bulk, { ids: bulk.entityIds, taskIdsToUnlink: [] }],
    [enable, { pluginMetadata: { id: 'doc-mode', isEnabled: true } }],
    [forget, { pluginId: 'doc-mode' }],
    [persist, { pluginUserData: { id: keyed, data: '' } }],
    [erase, { pluginId: keyed }],
    [clear, { taskId: 't' }],
  ];
  expect(integrationTypes.toSorted()).toEqual(cases.map(([op]) => op.actionType).sort());
  for (const [op, actionPayload] of cases) {
    const payload = { actionPayload, entityChanges: [] };
    const compact = { ...op, entityIds: undefined };
    if (op.entityIds.length > 1)
      expect(() => applyIntegration(s, compact, payload)).toThrow('REFERENCE');
    else validateIntegrations(applyIntegration(s, compact, payload));
    for (const patch of [{ entityType: 'REMINDER' }, { opType: 'BATCH' }, { actionType: 'constructor' }])
      expect(() => replay(s, { ...op, ...patch }, actionPayload)).toThrow('UNSUPPORTED');
    for (const patch of [{ entityId: 'wrong' }, { entityIds: [] }, { entityIds: [...op.entityIds, 'extra'] }])
      expect(() => replay(s, { ...op, ...patch }, actionPayload)).toThrow('REFERENCE');
    expect(() => replay(s, op, { ...actionPayload, type: hidden })).toThrow('DELTA');
    expect(() => applyIntegration(s, op, { ...payload, entityChanges: [{}] })).toThrow('DELTA');
    expect(() => applyIntegration(s, op, { ...payload, meta: {} })).toThrow('DELTA');
  }
  expect(() => replay(s, enable, { pluginMetadata: { id: 'doc-mode', isEnabled: true, extra: hidden } })).toThrow('DELTA');
  expect(() => replay(s, persist, { pluginUserData: { id: keyed, data: {} } })).toThrow('DELTA');
  expect(() => replay(s, erase, { pluginId: 'doc-mode' })).toThrow('REFERENCE');
});
