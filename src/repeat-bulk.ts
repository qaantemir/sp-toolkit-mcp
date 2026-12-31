import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { reduce } from '../vendor/reducers.js';
import { SUPER_SYNC_MAX_ENTITY_IDS_PER_OP } from '../vendor/supersync-http-constants';
import { requireValid, type apply, type State } from './state';

const id = z.string().min(1).max(255).refine(
  (k) => k === k.trim() && !(k in Object.prototype) && !['null', 'undefined', 'prototype'].includes(k),
);
const unique = (keys: string[]) => new Set(keys).size === keys.length;
const ids = z.array(id).min(1).max(SUPER_SYNC_MAX_ENTITY_IDS_PER_OP).refine(unique);
const day = z.iso.date();
const dates = z.array(day).refine(unique).optional();
const pause = z.object({ isPaused: z.boolean(), resumeOnDay: day.optional() });
const changes = z.union([
  z.strictObject({ isPaused: z.boolean() }),
  z.strictObject({ projectId: id.nullable() }),
]);
const actions = {
  '[TaskRepeatCfg] Update multiple TaskRepeatCfgs': ['UPD', z.strictObject({ ids, changes })],
  '[TaskRepeatCfg] Delete TaskRepeatCfg': ['DEL', z.strictObject({ id })],
  '[TaskRepeatCfg] Delete multiple TaskRepeatCfgs': ['DEL', z.strictObject({ ids })],
  '[TaskRepeatCfg] Delete Single Instance': ['UPD', z.strictObject({ repeatCfgId: id, dateStr: day })],
} as const;
export const repeatBulkTypes: string[] = Object.keys(actions);

function index(group: { ids: string[]; entities: Record<string, { id: string }> }) {
  const keys = new Set(group.ids);
  requireValid(
    keys.size === group.ids.length &&
      keys.size === Object.keys(group.entities).length &&
      group.ids.every((k) => group.entities[k]?.id === k),
    'REFERENCE',
  );
  return keys;
}

// Neither feature DEL unlinks tasks or cleans the archives, unlike the shared DEL.
const children = z.array(z.object({ id, repeatCfgId: id.optional(), subTasks: z.tuple([]).optional() }));
function requireUnlinked(s: State, targets: Set<string>) {
  requireValid(s.archiveYoung?.task && s.archiveOld?.task, 'MISSING_SLICE');
  for (const group of [s.task, s.archiveYoung.task, s.archiveOld.task]) {
    index(group);
    for (const t of Object.values(group.entities)) {
      requireValid(!t.repeatCfgId || !targets.has(t.repeatCfgId), 'REFERENCE');
      if (t.subTasks === undefined) continue;
      const cached = children.safeParse(t.subTasks);
      requireValid(cached.success, 'UNSUPPORTED');
      for (const child of cached.data)
        requireValid(!child.repeatCfgId || !targets.has(child.repeatCfgId), 'REFERENCE');
    }
  }
}

export const applyRepeatBulk: typeof apply = (s, op, payload) => {
  const { actionType: type, entityId, entityIds, entityType, opType } = op;
  requireValid(Object.hasOwn(actions, type), 'UNSUPPORTED');
  const [kind, schema] = actions[type as keyof typeof actions];
  requireValid(entityType === 'TASK_REPEAT_CFG' && opType === kind, 'UNSUPPORTED');
  const parsed = z.strictObject({ actionPayload: schema, entityChanges: z.tuple([]) }).safeParse(payload);
  requireValid(parsed.success, 'DELTA');
  const a = parsed.data.actionPayload;
  const keys = 'ids' in a ? a.ids : ['id' in a ? a.id : a.repeatCfgId];
  // SuperSync omits entityIds on download when the scalar covers the whole set.
  requireValid(
    entityId === keys[0] &&
      (entityIds === undefined ? keys.length === 1 : isDeepStrictEqual(entityIds, keys)),
    'REFERENCE',
  );
  const current = s.taskRepeatCfg;
  requireValid(current, 'MISSING_SLICE');
  const known = index(current);
  requireValid(keys.every((k) => known.has(k)), 'REFERENCE');
  const expected = { ...current, entities: { ...current.entities } };
  if ('changes' in a) {
    const patch = a.changes;
    if ('projectId' in patch && patch.projectId !== null) {
      const project = s.project.entities[patch.projectId];
      requireValid(
        project?.id === patch.projectId && s.project.ids.includes(patch.projectId) &&
          !project.isArchived && !project.isDone,
        'REFERENCE',
      );
    }
    const tagged = 'projectId' in patch && patch.projectId === null ? index(s.tag) : undefined;
    for (const key of keys) {
      const cfg = current.entities[key];
      if ('isPaused' in patch) requireValid(pause.safeParse(cfg).success, 'UNSUPPORTED');
      if (tagged) {
        const tags = ids.safeParse(cfg.tagIds);
        requireValid(
          tags.success && tags.data.some((k) => k !== 'TODAY') && tags.data.every((k) => tagged.has(k)),
          'REFERENCE',
        );
      }
      // Only updateOne applies withPausePair; updateMany retains resumeOnDay.
      expected.entities[key] = { ...cfg, ...patch };
    }
  } else if ('repeatCfgId' in a) {
    const cfg = current.entities[a.repeatCfgId];
    const prior = dates.safeParse(cfg.deletedInstanceDates);
    requireValid(prior.success, 'SNAPSHOT');
    const skipped = prior.data ?? [];
    if (!skipped.includes(a.dateStr))
      expected.entities[a.repeatCfgId] = { ...cfg, deletedInstanceDates: [...skipped, a.dateStr] };
  } else {
    const targets = new Set(keys);
    requireUnlinked(s, targets);
    expected.ids = current.ids.filter((key) => !targets.has(key));
    for (const key of keys) delete expected.entities[key];
  }
  const before = { ...s, tasks: s.task, projects: s.project };
  const meta = { entityType, entityId, entityIds, opType, isPersistent: true, isRemote: true };
  try {
    const next = reduce(before, { ...a, type, meta });
    requireValid(isDeepStrictEqual(next, { ...before, taskRepeatCfg: expected }), 'REDUCER');
    return { ...s, taskRepeatCfg: next.taskRepeatCfg };
  } catch {
    throw Error('REDUCER');
  }
};
