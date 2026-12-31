import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { reduce } from '../vendor/reducers.js';
import { SUPER_SYNC_MAX_ENTITY_IDS_PER_OP } from '../vendor/supersync-http-constants';
import { requireValid, validate, type apply, type State } from './state';

const id = z.string().min(1).max(255).refine(
  (k) => k === k.trim() && !(k in Object.prototype) && !['null', 'undefined', 'prototype'].includes(k),
);
const order = z.strictObject({
  ids: z.array(id).min(1).max(SUPER_SYNC_MAX_ENTITY_IDS_PER_OP)
    .refine((ids) => new Set(ids).size === ids.length),
});
const rounding = z.enum(['5M', 'QUARTER', 'HALF', 'HOUR']).nullish();
const settings = z.looseObject({
  roundWorkTimeTo: rounding,
  roundStartTimeTo: rounding,
  roundEndTimeTo: rounding,
  separateTasksBy: z.string(),
  groupBy: z.enum(['DATE', 'PARENT', 'TASK', 'WORKLOG']),
  cols: z.array(z.enum([
    'EMPTY', 'DATE', 'START', 'END', 'TITLES', 'TITLES_INCLUDING_SUB', 'NOTES', 'PROJECTS', 'TAGS',
    'TIME_MS', 'TIME_STR', 'TIME_CLOCK', 'ESTIMATE_MS', 'ESTIMATE_STR', 'ESTIMATE_CLOCK',
  ])),
});
const config = {
  sectionKey: z.literal('worklogExportSettings'),
  data: z.strictObject(settings.shape).partial().refine(
    (data) => Object.keys(data).length > 0 && Object.values(data).every((v) => v !== undefined),
  ),
};
const previous = z.looseObject({ worklogExportSettings: z.looseObject({}).optional() });
const actions = {
  '[Project] Update Project Order': ['PROJECT', 'MOV', order],
  '[Tag] Update Tag Order': ['TAG', 'MOV', order],
  '[Tag] Update Advanced Config': ['TAG', 'UPD', z.strictObject({ tagId: id, ...config })],
  '[Project] Update Project Advanced Cfg': ['PROJECT', 'UPD', z.strictObject({ projectId: id, ...config })],
} as const;
export const contextOrderTypes: string[] = Object.keys(actions);

function projectOrder({ ids, entities }: State['project'], requested: string[]) {
  const inbox = 'INBOX_PROJECT';
  const prefix = ids.includes(inbox) ? [inbox] : [];
  const current = ids.filter((k) => k !== inbox);
  const sorted = requested.filter((k) => k !== inbox);
  if (sorted.length === current.length) return [...prefix, ...sorted];

  // Partial branches use the original ids, so including Inbox would add it twice.
  requireValid(sorted.length === requested.length, 'REFERENCE');
  for (const k of current) {
    const { isArchived, isHiddenFromMenu } = entities[k];
    requireValid(
      (isArchived === undefined || typeof isArchived === 'boolean') &&
        (isHiddenFromMenu === undefined || typeof isHiddenFromMenu === 'boolean'),
      'SNAPSHOT',
    );
  }
  const archived = current.filter((k) => entities[k].isArchived);
  const active = current.filter((k) => !entities[k].isArchived);
  const hidden = (k: string) => entities[k].isHiddenFromMenu;
  const selected = new Set(requested);
  const matches = (group: string[]) => group.length === selected.size && group.every((k) => selected.has(k));
  if (matches(active.filter((k) => !hidden(k)))) {
    // SP appends archived and hidden separately, even when they overlap.
    requireValid(!archived.some(hidden), 'REFERENCE');
    return [...prefix, ...requested, ...archived, ...active.filter(hidden)];
  }
  if (matches(active)) return [...prefix, ...requested, ...archived];
  requireValid(matches(archived), 'REFERENCE');
  return [...prefix, ...active, ...requested];
}

export const applyContextOrder: typeof apply = (s, op, payload) => {
  const { actionType: type, entityType, opType, entityId, entityIds } = op;
  requireValid(Object.hasOwn(actions, type), 'UNSUPPORTED');
  const [target, kind, schema] = actions[type as keyof typeof actions];
  requireValid(entityType === target && opType === kind, 'UNSUPPORTED');
  const parsed = z.strictObject({ actionPayload: schema, entityChanges: z.tuple([]) }).safeParse(payload);
  requireValid(parsed.success, 'DELTA');
  const a = parsed.data.actionPayload;
  const keys = 'ids' in a ? a.ids : ['projectId' in a ? a.projectId : a.tagId];
  requireValid(
    entityId === keys[0] &&
      (entityIds === undefined ? keys.length === 1 : isDeepStrictEqual(entityIds, keys)),
    'REFERENCE',
  );
  const project = target === 'PROJECT';
  const current = project ? s.project : s.tag;
  const known = new Set(current.ids);
  requireValid(
    known.size === current.ids.length && known.size === Object.keys(current.entities).length &&
      current.ids.every((k) => current.entities[k]?.id === k) && keys.every((k) => known.has(k)),
    'REFERENCE',
  );
  validate(s);
  const expected = { ...current };
  if ('ids' in a) {
    requireValid(project || a.ids.length === known.size, 'REFERENCE');
    expected.ids = project ? projectOrder(s.project, a.ids) : [...a.ids];
  } else {
    const item = current.entities[entityId];
    // Only the project reducer tolerates an absent advancedCfg.
    const cfg = previous.safeParse(project && item.advancedCfg === undefined ? {} : item.advancedCfg);
    requireValid(cfg.success, 'SNAPSHOT');
    const worklogExportSettings = { ...cfg.data.worklogExportSettings, ...a.data };
    requireValid(settings.safeParse(worklogExportSettings).success, 'DELTA');
    const advancedCfg = { ...cfg.data, worklogExportSettings };
    expected.entities = { ...current.entities, [entityId]: { ...item, advancedCfg } };
  }
  const before = { ...s, tasks: s.task, projects: s.project };
  const meta = { entityType, entityId, entityIds, opType, isPersistent: true, isRemote: true };
  try {
    const next = reduce(before, { ...a, type, meta });
    requireValid(isDeepStrictEqual(next, { ...before, [project ? 'projects' : 'tag']: expected }), 'REDUCER');
    return project ? { ...s, project: next.projects } : { ...s, tag: next.tag };
  } catch {
    throw Error('REDUCER');
  }
};
