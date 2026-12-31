import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { reduce } from '../vendor/reducers.js';
import type { Change } from './commands';
import { publicText } from './public-text';
import { requireValid, type apply, type State } from './state';

const add = '[TaskAttachment] Add TaskAttachment';
const update = '[TaskAttachment] Update TaskAttachment';
const remove = '[TaskAttachment] Delete TaskAttachment';
export const attachmentTypes: string[] = [add, update, remove];

const taskId = z
  .string()
  .min(1)
  .max(255)
  .refine(
    (k) =>
      k === k.trim() && !(k in Object.prototype) && !['prototype', 'null', 'undefined'].includes(k),
  );
export const attachmentId = taskId.regex(/^[A-Za-z0-9_-]{1,64}$/).refine(publicText);
export const linkTitle = z
  .string()
  .min(1)
  .max(200)
  .refine((v) => v === v.trim() && /^[\p{L}\p{M}\p{N} .,_+()'’–—-]+$/u.test(v) && publicText(v));
// Plain HTTPS bookmarks only. Reject noncanonical input before URL can normalize it.
const wireUrl = z
  .string()
  .max(2048)
  .regex(/^https:\/\/[a-z0-9.-]+(?:\/[a-zA-Z0-9_~-][a-zA-Z0-9._~-]*)*\/?$/)
  .refine((v) => {
    const url = URL.parse(v);
    return (
      url &&
      (url.href === v || url.href === `${v}/`) &&
      z.regexes.domain.test(url.hostname) &&
      !/(?:^|[^a-z0-9])(?:invit(?:e|ation)s?|reset|recovery|verify|magic[-_]?link|log[-_]?in|sign[-_]?in|activate|access|share[d]?)(?:[^a-z0-9]|$)/i.test(v) &&
      !/(^|\.)localhost(\.|$)|\.(local|localdomain|internal|lan|home|corp|arpa|onion)$/.test(
        url.hostname,
      ) &&
      publicText(v)
    );
  });
// Historical bookmarks can contain UUIDs. Replay them without publishing or editing them.
export const linkUrl = wireUrl.refine(v => !/(?:^|[^a-z0-9])(?:join|redeem)(?:[^a-z0-9]|$)|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/i.test(v));

export const wireLink = z.strictObject({
  id: attachmentId,
  type: z.literal('LINK'),
  path: wireUrl,
  title: linkTitle.optional(),
  icon: z.literal('bookmark').optional(),
});
// The Web edit dialog passes the entire resolved list item back to the service.
const editedLink = wireLink
  .extend({
    resolvedPath: wireUrl,
    resolvedOriginalPath: wireUrl,
    isLoading: z.literal(false),
  })
  .refine((r) => r.resolvedPath === r.resolvedOriginalPath);
const storedLink = z.union([wireLink, editedLink]);
const publicLink = storedLink.refine(r => linkUrl.safeParse(r.path).success &&
  (!('resolvedPath' in r) || linkUrl.safeParse(r.resolvedPath).success));
const patch = wireLink
  .pick({ title: true, path: true })
  .partial()
  .refine((p) => Object.keys(p).length && Object.values(p).every((v) => v !== undefined));
const action = z.union([
  z.strictObject({ taskId, taskAttachment: wireLink }),
  z.strictObject({
    taskId,
    taskAttachment: z.strictObject({ id: attachmentId, changes: z.union([patch, storedLink]) }),
  }),
  z.strictObject({ taskId, id: attachmentId }),
]);
const envelope = z.strictObject({ actionPayload: action, entityChanges: z.tuple([]) });
const stored = z.array(
  z.looseObject({
    id: z.string().min(1).nullable(),
    type: z.enum(['LINK', 'FILE', 'IMG', 'COMMAND', 'NOTE']),
  }),
);

function checked(s: State, id: string) {
  const task = s.task.entities[id];
  requireValid(taskId.safeParse(id).success && task?.id === id, 'NOT_FOUND');
  requireValid(task.attachments !== undefined, 'MISSING_SLICE');
  const parsed = stored.safeParse(task.attachments);
  requireValid(parsed.success, 'SNAPSHOT');
  // The reducer edits/removes every match, including non-links with the same ID.
  const ids = parsed.data.map((r) => r.id).filter((k) => k !== null);
  requireValid(new Set(ids).size === ids.length, 'REFERENCE');
  return parsed.data;
}

export function attachmentRows(s: State, id: string) {
  return checked(s, id).flatMap((item) => {
    const parsed = publicLink.safeParse(item);
    if (!parsed.success) return [];
    const { id, path, title } = parsed.data;
    return [{ id, url: path, ...(title !== undefined && { title }) }];
  });
}

function plan(s: State, a: z.infer<typeof action>) {
  const attachments = checked(s, a.taskId);
  const row = 'id' in a ? a : a.taskAttachment;
  const index = attachments.findIndex((r) => r.id === row.id);
  if ('type' in row) {
    requireValid(index === -1, 'CONFLICT');
    attachments.push(row);
    return { actionType: add, attachments };
  }
  requireValid(index !== -1, 'REFERENCE');
  const current = storedLink.safeParse(attachments[index]);
  requireValid(current.success, 'UNSUPPORTED');
  const prior = current.data;
  if (!('changes' in row)) {
    attachments.splice(index, 1);
    return { actionType: remove, attachments, prior };
  }
  const { changes } = row;
  requireValid(!('id' in changes) || changes.id === row.id, 'REFERENCE');
  requireValid(!('resolvedPath' in changes) || changes.resolvedPath === prior.path, 'REFERENCE');
  attachments[index] = { ...prior, ...changes };
  return { actionType: update, attachments, prior };
}

function prepare(s: State, input: unknown, confirmUrl?: string): Change {
  const parsed = action.safeParse(input);
  requireValid(parsed.success, 'INVALID_PARAMS');
  const a = parsed.data;
  const { actionType, prior } = plan(s, a);
  if (prior) requireValid(publicLink.safeParse(prior).success, 'UNSUPPORTED');
  const task = s.task.entities[a.taskId];
  requireValid(!/^SP-TEST-/i.test(task.title.trim()), 'FORBIDDEN');
  requireValid(
    !task.issueId && !task.issueProviderId && !task.issueType && !task.repeatCfgId,
    'UNSUPPORTED',
  );
  const project = s.project.entities[task.projectId];
  requireValid(
    project?.id === task.projectId && !project.isArchived && !project.isDone,
    'REFERENCE',
  );
  if ('id' in a) requireValid(prior?.path === confirmUrl, 'CONFLICT');
  else if ('changes' in a.taskAttachment)
    requireValid(!isDeepStrictEqual(prior, { ...prior, ...a.taskAttachment.changes }), 'CONFLICT');
  return {
    actionType,
    opType: 'UPD',
    entityType: 'TASK',
    entityId: a.taskId,
    payload: { actionPayload: a, entityChanges: [] },
  };
}

export function addLinkAttachment(s: State, taskId: string, url: string, title?: string) {
  requireValid(linkUrl.safeParse(url).success, 'INVALID_PARAMS');
  return prepare(s, {
    taskId,
    taskAttachment: {
      id: crypto.randomUUID(),
      type: 'LINK',
      path: url,
      ...(title !== undefined && { title }),
    },
  });
}

const edit = z.strictObject({ url: linkUrl.optional(), title: linkTitle.optional() });
export function updateLinkAttachment(
  s: State,
  taskId: string,
  id: string,
  input: z.infer<typeof edit>,
) {
  const parsed = edit.safeParse(input);
  requireValid(parsed.success, 'INVALID_PARAMS');
  const { url, title } = parsed.data;
  const changes = {
    ...(url !== undefined && { path: url }),
    ...(title !== undefined && { title }),
  };
  return prepare(s, { taskId, taskAttachment: { id, changes } });
}

export function removeLinkAttachment(s: State, taskId: string, id: string, url: string) {
  return prepare(s, { taskId, id }, url);
}

export const applyAttachment: typeof apply = (s, op, payload) => {
  const parsed = envelope.safeParse(payload);
  requireValid(parsed.success, 'DELTA');
  const a = parsed.data.actionPayload;
  const id = a.taskId;
  requireValid(
    op.entityId === id && (op.entityIds === undefined || isDeepStrictEqual(op.entityIds, [id])),
    'REFERENCE',
  );
  const { actionType, attachments } = plan(s, a);
  requireValid(
    op.entityType === 'TASK' && op.opType === 'UPD' && op.actionType === actionType,
    'UNSUPPORTED',
  );
  const before = { ...s, tasks: s.task, projects: s.project };
  const next = reduce(before, { type: actionType, ...a, meta: { isRemote: true } });
  const task = { ...s.task.entities[id], attachments };
  const tasks = { ...s.task, entities: { ...s.task.entities, [id]: task } };
  requireValid(isDeepStrictEqual(next, { ...before, tasks }), 'REDUCER');
  return { ...s, task: next.tasks };
};
