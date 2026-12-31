import { expect, test } from 'vitest';
import {
  addLinkAttachment,
  applyAttachment,
  attachmentRows,
  attachmentTypes,
  removeLinkAttachment,
  updateLinkAttachment,
} from '../src/attachments';
import { commands, type Change } from '../src/commands';
import { queries } from '../src/queries';
import { apply, snapshot, validate, type State } from '../src/state';
import { SuperSyncOperationSchema } from '../vendor/supersync-http-contract';
import { attachmentCycle } from './attachments.mjs';
import { fixture } from './examples';

const link = { id: 'link', type: 'LINK', path: 'https://a.test', title: 'Old' };
const url = 'https://example.test/Docs/guide-1.html';
const file = { id: 'local', type: 'FILE', path: '/private/document' };
function state(attachments: unknown = []) {
  const s = snapshot.parse(fixture());
  s.task.entities.t.attachments = attachments;
  return s;
}

function replay(s: State, change: Change) {
  const op = SuperSyncOperationSchema.parse({
    ...change,
    entityIds: [change.entityId],
    id: crypto.randomUUID(),
    clientId: 'lab',
    vectorClock: { lab: 1 },
    timestamp: Date.now(),
    schemaVersion: 4,
  });
  expect(attachmentTypes).toContain(op.actionType);
  expect(op).toMatchObject({ entityType: 'TASK', opType: 'UPD', entityId: 't' });
  const next = apply(s, op, op.payload);
  validate(next);
  return next;
}

test('all three SP operations update one task; preserve siblings, order and tracked time', () => {
  const s = state([file, link]);
  const add = addLinkAttachment(s, 't', url);
  const created = replay(s, add);
  const id = attachmentRows(created, 't')[1].id;
  expect(id).not.toBe('t');
  expect(add.actionType).toBe('[TaskAttachment] Add TaskAttachment');
  expect(add.payload).toStrictEqual({
    actionPayload: { taskId: 't', taskAttachment: { id, type: 'LINK', path: url } },
    entityChanges: [],
  });
  expect(attachmentRows(created, 't')).toStrictEqual([
    { id: 'link', url: link.path, title: 'Old' },
    { id, url },
  ]);
  expect(() => replay(created, add)).toThrow('CONFLICT');
  const edit = updateLinkAttachment(created, 't', id, { title: 'Guide' });
  expect(edit.actionType).toBe('[TaskAttachment] Update TaskAttachment');
  expect(edit.payload.actionPayload).toStrictEqual({
    taskId: 't',
    taskAttachment: { id, changes: { title: 'Guide' } },
  });
  const named = replay(created, edit);
  const changed = replay(named, updateLinkAttachment(named, 't', id, { url: link.path }));
  expect(changed.task.entities.t.attachments).toStrictEqual([
    file,
    link,
    { id, path: link.path, title: 'Guide', type: 'LINK' },
  ]);
  expect(changed.task.entities.t.timeSpentOnDay).toEqual({ '2026-03-01': 1250 });
  expect(changed.task.entities.b).toBe(s.task.entities.b);
  expect(() => removeLinkAttachment(changed, 't', id, url)).toThrow('CONFLICT');
  const del = removeLinkAttachment(changed, 't', id, link.path);
  expect(del.actionType).toBe('[TaskAttachment] Delete TaskAttachment');
  expect(del.payload).toStrictEqual({ actionPayload: { taskId: 't', id }, entityChanges: [] });
  expect(replay(changed, del)).toStrictEqual(s);
  expect(() => replay(s, del)).toThrow('REFERENCE');
  expect(s.task.entities.t.attachments).toEqual([file, link]);
});

const editOp = {
  entityId: 't',
  entityType: 'TASK',
  opType: 'UPD',
  actionType: '[TaskAttachment] Update TaskAttachment',
};
const editPayload = (changes: object) => ({
  actionPayload: { taskId: 't', taskAttachment: { id: 'link', changes } },
  entityChanges: [],
});

test('SP Web full-item edits bind the original resolved paths and ID; only public fields leave the query', () => {
  const s = state([link]);
  const changes = {
    ...link,
    title: 'Guide',
    path: url,
    icon: 'bookmark',
    resolvedPath: link.path,
    resolvedOriginalPath: link.path,
    isLoading: false,
  };
  const next = applyAttachment(s, editOp, editPayload(changes));
  expect(next.task.entities.t.attachments).toStrictEqual([changes]);
  expect(attachmentRows(next, 't')).toStrictEqual([{ id: 'link', title: 'Guide', url }]);
  expect(replay(next, removeLinkAttachment(next, 't', 'link', url))).toStrictEqual(state());
  for (const fields of [
    { id: 'other' },
    { type: 'IMG' },
    { resolvedPath: url },
    { resolvedOriginalPath: url, resolvedPath: url },
    { isLoading: true },
  ])
    expect(() => applyAttachment(s, editOp, editPayload({ ...changes, ...fields }))).toThrow();
});

test.each([`${url}/${crypto.randomUUID()}`, 'https://example.org/join/Abcd1234-efgh5678'])('historical private paths replay through removal without becoming public or writable', (path) => {
  const initial = state();
  const added = apply(initial, { ...editOp, actionType: attachmentTypes[0] }, {
    actionPayload: {taskId: 't', taskAttachment: {...link, path}}, entityChanges: [],
  });
  const edited = apply(added, editOp, editPayload({path: `${path}/guide`}));
  expect(edited.task.entities.t.attachments).toEqual([{...link, path:`${path}/guide`}]);
  for (const s of [added,edited]) {
    expect(attachmentRows(s,'t')).toEqual([]);
    expect(() => updateLinkAttachment(s,'t',link.id,{url})).toThrow('UNSUPPORTED');
    expect(() => removeLinkAttachment(s,'t',link.id,path)).toThrow('UNSUPPORTED');
  }
  expect(() => addLinkAttachment(initial,'t',path)).toThrow('INVALID_PARAMS');
  expect(() => updateLinkAttachment(state([link]),'t',link.id,{url:path})).toThrow('INVALID_PARAMS');
  expect(apply(edited, {...editOp, actionType:attachmentTypes[2]}, {
    actionPayload:{taskId:'t',id:link.id},entityChanges:[],
  })).toStrictEqual(initial);
});

test('unsafe links are neither accepted from clients nor exposed or modified from a snapshot', () => {
  const s = state([link]);
  for (const path of [
    '/home/user/doc',
    'C:\\private',
    '\\\\host\\share',
    'file:///tmp/x',
    'javascript:alert(1)',
    'data:text/plain,x',
    'http://example.test',
    '//example.test',
    'https:///example.test',
    'https://user:pass@example.test',
    'https://@example.test',
    'https://example.test\\@evil.test',
    'https://intranet',
    'https://host.local',
    'https://localhost',
    'https://app.localhost',
    'https://127.0.0.1',
    'https://[::1]',
    'https://0x7f000001',
    'https://192.168.1.1',
    'https://example.test:1234',
    `${url}?token=private`,
    `${url}#private`,
    `${url}?`,
    `${url}#`,
    `${url}/../x`,
    `${url}/.env`,
    `${url}/%2fhome`,
    `${url}/token/private`,
    `${url}/ghp_synthetic`,
    `${url}/glpat-${'a'.repeat(20)}`,
    `${url}/invite/${crypto.randomUUID()}`,
    `${url}/reset/short`,
    `${url}/magic-link/short`,
    `${url}/share/short`,
    `${url}/key/private`,
    `${url}/sessionId/private`,
    `${url}/sig/private`,
    `${url}/a\nb`,
    `${url}/` + 'a'.repeat(2048),
  ]) {
    expect(() => addLinkAttachment(s, 't', path)).toThrow(/^INVALID_PARAMS$/);
    expect(() => updateLinkAttachment(s, 't', 'link', { url: path })).toThrow(/^INVALID_PARAMS$/);
    expect(() => applyAttachment(s, editOp, editPayload({ path }))).toThrow(/^DELTA$/);
    const unsafe = state([{ ...link, path }]);
    expect(attachmentRows(unsafe, 't')).toEqual([]);
    expect(() => removeLinkAttachment(unsafe, 't', link.id, path)).toThrow(/^UNSUPPORTED$/);
  }
});

test('hide unsupported types and untrusted fields, even when their URLs look safe', () => {
  const hidden = [
    file,
    { ...link, id: null },
    { ...link, id: 'img', type: 'IMG' },
    { ...link, id: 'cmd', type: 'COMMAND' },
    { ...link, id: 'note', type: 'NOTE' },
    { ...link, id: 'extra', originalImgPath: '/private' },
    { ...link, id: 'label', title: 'https://user:pass@example.test' },
    { ...link, id: 'sp_cap_synthetic' },
    { ...link, id: 'glpat-' + 'a'.repeat(20) },
    { ...link, id: 'unsafe-title', title: 'Link glpat-' + 'a'.repeat(20) },
  ];
  const s = state([...hidden, link]);
  expect(attachmentRows(s, 't')).toStrictEqual([{ id: 'link', title: link.title, url: link.path }]);
  expect(
    replay(s, removeLinkAttachment(s, 't', link.id, link.path)).task.entities.t.attachments,
  ).toStrictEqual(hidden);
  for (const id of ['local', 'img', 'cmd', 'note', 'extra', 'label']) {
    expect(() => removeLinkAttachment(s, 't', id, link.path)).toThrow('UNSUPPORTED');
    expect(() => updateLinkAttachment(s, 't', id, { title: 'Now' })).toThrow('UNSUPPORTED');
  }
  for (const title of [
    '',
    ' ',
    ' bad',
    '/private/file',
    'token: private',
    'Bearer abc',
    'a'.repeat(201),
  ])
    expect(() => addLinkAttachment(s, 't', url, title)).toThrow('INVALID_PARAMS');
});

test('reject missing, malformed, ambiguous or protected targets and empty or ineffective edits', () => {
  const s = state([link]);
  expect(() => attachmentRows(s, 'missing')).toThrow('NOT_FOUND');
  expect(() => addLinkAttachment(s, '__proto__', url)).toThrow('INVALID_PARAMS');
  expect(() => updateLinkAttachment(s, 't', 'other', { url })).toThrow('REFERENCE');
  expect(() => updateLinkAttachment(s, 't', 'link', {})).toThrow('INVALID_PARAMS');
  expect(() => updateLinkAttachment(s, 't', 'link', { title: 'Old' })).toThrow('CONFLICT');
  const duplicate = state([link, { ...file, id: link.id }]);
  expect(() => removeLinkAttachment(duplicate, 't', 'link', link.path)).toThrow('REFERENCE');
  expect(() => applyAttachment(duplicate, editOp, editPayload({ path: url }))).toThrow('REFERENCE');
  for (const items of [null, {}, [null], [{ type: 'LINK' }], [{ id: 'k', type: 'NEW' }]])
    expect(() => addLinkAttachment(state(items), 't', url)).toThrow('SNAPSHOT');
  delete s.task.entities.t.attachments;
  expect(() => addLinkAttachment(s, 't', url)).toThrow('MISSING_SLICE');
  for (const fields of [
    { issueId: 'i' },
    { issueProviderId: 'p' },
    { issueType: 'JIRA' },
    { repeatCfgId: 'r' },
  ]) {
    const linked = state();
    Object.assign(linked.task.entities.t, fields);
    expect(() => addLinkAttachment(linked, 't', url)).toThrow('UNSUPPORTED');
  }
  const marker = state([link]);
  marker.task.entities.t.title = ' SP-TEST-protected';
  expect(() => removeLinkAttachment(marker, 't', 'link', link.path)).toThrow('FORBIDDEN');
  const archived = state();
  archived.project.entities.INBOX_PROJECT.isArchived = true;
  expect(() => addLinkAttachment(archived, 't', url)).toThrow('REFERENCE');
});

test('bind action, footprint and payload independently; reject unproven side effects', () => {
  const s = state([link]);
  const payload = editPayload({ title: 'New' });
  for (const fields of [
    { opType: 'DEL' },
    { entityType: 'ATTACHMENT' },
    { actionType: '[TaskAttachment] Add TaskAttachment' },
    { actionType: '[TaskAttachment] Delete TaskAttachment' },
    { actionType: 'unknown' },
  ])
    expect(() => applyAttachment(s, { ...editOp, ...fields }, payload)).toThrow('UNSUPPORTED');
  for (const fields of [
    { entityId: 'link' },
    { entityIds: [] },
    { entityIds: ['other'] },
    { entityIds: ['t', 'b'] },
  ])
    expect(() => applyAttachment(s, { ...editOp, ...fields }, payload)).toThrow('REFERENCE');
  for (const bad of [
    { ...payload, entityChanges: [{}] },
    { ...payload, clearedFields: ['title'] },
    { ...payload, actionPayload: { ...payload.actionPayload, id: 'other' } },
    editPayload({}),
    editPayload({ id: 'x' }),
    editPayload({ type: 'COMMAND' }),
    editPayload({ path: url, originalImgPath: 'file:///private' }),
  ])
    expect(() => applyAttachment(s, editOp, bad)).toThrow('DELTA');
});

test('domain cycle takes the link ID from readback and stops before removing a changed link', async () => {
  for (const peerEdit of [false, true]) {
    let s = state();
    let seq = 1;
    let removed = false;
    const cycle = attachmentCycle({
      run: `SP-LAB-${crypto.randomUUID()}`,
      task: async () => 't',
      read: async (name: string, args: unknown) => {
        expect(name).toBe('list_link_attachments');
        const q = queries.list_link_attachments;
        const cursor = { state: s, seq, receivedAt: 0, clock: {}, seen: new Set<string>() };
        return q.execute(cursor, q.parse(args));
      },
      write: async (name: keyof typeof commands, args: Record<string, string>) => {
        const cmd = commands[name];
        expect(cmd.destructive).toBe(name === 'remove_link_attachment');
        const change = cmd.prepare(s, { ...args, expectedSeq: seq++ });
        s = replay(s, change);
        if (peerEdit && name === 'update_link_attachment')
          s = replay(s, updateLinkAttachment(s, args.id, args.attachmentId, { title: 'Peer' }));
        return change.entityId;
      },
      remove: async (id: string) => {
        expect(id).toBe('t');
        expect(s).toStrictEqual(state());
        removed = true;
      },
    });
    if (peerEdit) {
      await expect(cycle).rejects.toThrow('ATTACHMENT_UPDATE');
      expect(attachmentRows(s, 't')[0].title).toBe('Peer');
    } else await cycle;
    expect(removed).toBe(!peerEdit);
  }
});
