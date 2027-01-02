import { apply, snapshot, requireValid, validate, type State } from './state';
import { decrypt, encrypt } from '../vendor/encryption';
import {
  SuperSyncDownloadOpsResponseSchema as page,
  SuperSyncOperationSchema,
  SuperSyncUploadOpsRequestSchema as upload,
  SuperSyncUploadOpsResponseSchema as ack,
  type SuperSyncServerOperation,
} from '../vendor/supersync-http-contract';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { commands, type Change } from './commands';
import { flows } from './flows';
import { outbox, type Intent, type Pending } from './outbox';
import { requireTimerTarget } from './worklog';
import { archiveSessionDays } from './archive';
import { AppliedRefresh, CascadeConflict } from './receipt';
import { configAction, reduceSettings } from './settings';
import { migrateState, migrateOperation } from '../vendor/reducers.js';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { SUPER_SYNC_ERROR_CODES } from '../vendor/supersync-http-constants';
import { toolProfile } from './profiles';
import { checkpoint } from './checkpoint';

const writers = {
  ...commands,
  stop_timer: flows.stop_timer,
  generate_occurrence: flows.generate_occurrence,
};

function parseJson(text: string) {
  return JSON.parse(text, (k, v) => {
    if (['__proto__', 'prototype', 'constructor'].includes(k)) throw Error();
    return v;
  });
}
export async function readPage(response: Response, limit = 64 * 1024 * 1024, budget?: { remaining: number }) {
  requireValid(response.body, 'CONTRACT');
  const chunks: Buffer[] = [];
  let bytes = 0;
  try {
    for await (const chunk of response.body) {
      bytes += chunk.byteLength;
      if (budget) budget.remaining -= chunk.byteLength;
      if (bytes > limit || (budget && budget.remaining < 0)) break;
      chunks.push(Buffer.from(chunk));
    }
  } catch {
    throw Error('NETWORK');
  }
  requireValid(bytes <= limit && (!budget || budget.remaining >= 0), 'RESPONSE_LIMIT');
  try {
    return parseJson(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw Error('CONTRACT');
  }
}

// Diagnostics share the account and transport checks, but never accept an arbitrary URL.
export async function readDiagnostic(
  env: NodeJS.ProcessEnv,
  endpoint: 'devices' | 'status' | 'restore-points',
  limit?: number,
) {
  connect(env);
  const url = new URL(env.SP_SYNC_URL!);
  url.pathname = url.pathname.replace(/\/$/, '') + '/api/sync/' + endpoint;
  if (limit !== undefined) url.searchParams.set('limit', String(limit));
  const response = await fetch(url.href, {
    method: 'GET',
    headers: { Authorization: `Bearer ${env.SP_SYNC_TOKEN}` },
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  }).catch(() => { throw Error('NETWORK'); });
  if (response.status !== 200) throw Error([401, 403].includes(response.status) ? 'AUTH' : 'HTTP');
  return readPage(response, 65536);
}

export type Cursor = {
  localCompletion?: string;
  receivedAt: number;
  state: State;
  seq: number;
  seen: Set<string>;
  clock: Record<string, number>;
};

type Delta = Parameters<typeof apply>[1];
// The server strips invalid entries before pruning. Never post a clock it will change.
function uploadable(clock: Cursor['clock']) {
  const entries = Object.entries(clock);
  return entries.length <= 20 && entries.every(([key, n]) =>
    key.length > 0 && key.length <= 255 && Number.isSafeInteger(n) && n >= 0 && n <= 100_000_000);
}

function advance(base: Cursor, author: string) {
  const clock = { ...base.clock, [author]: (base.clock[author] ?? 0) + 1 };
  requireValid(uploadable(clock), 'CLOCK');
  return clock;
}

function absoluteTime(name: string) {
  return name === 'round_time_spent' || name === 'update_worklog';
}

// SP resolves membership at the receiver. Its /ops endpoint has no conditional delete.
function cascades(op: Pick<Delta,'opType'|'entityType'|'actionType'>) {
  return op.actionType === '[Task Shared] moveToArchive' ||
    op.actionType === '[Task Shared] deleteTaskRepeatCfg' ||
    op.actionType === '[MenuTree] Delete Folder' ||
    (op.opType === 'DEL' && ['TASK','PROJECT','TAG'].includes(op.entityType));
}

// SP may expand these operations using relationships absent from the wire IDs.
function checkMembership(op: Pick<Delta,'opType'|'actionType'>) {
  return op.opType==='DEL' || [
    '[Task Shared] moveToArchive', '[Task] Add SubTask', '[Task] Move sub task',
    '[Task Shared] convertToSubTask', '[Task Shared] convertToMainTask',
    '[Project] Move all backlog tasks to regular',
  ].includes(op.actionType);
}

function taskEdit(op:Delta, payload:unknown) {
  const a = (payload as { actionPayload?: { duration?: number; task?: { changes?: object } } })?.actionPayload;
  const additive=op.actionType==='[TimeTracking] Sync time spent' && Number(a?.duration)>0;
  const keys=op.actionType==='[Task Shared] updateTask' ? Object.keys(a?.task?.changes ?? {}) : [];
  const text=keys.length>0 && keys.every(k=>k==='title' || k==='notes');
  const moving=op.actionType==='[Task Shared] moveToOtherProject';
  const replacement=(keys.length===1 && keys[0]==='timeSpentOnDay') ||
    (op.actionType==='[Task] RoundTimeSpentForDay' && (op.entityIds?.length ?? 1)===1);
  return {keys,moving,additive,replacement,commutative:additive || text || moving || replacement};
}

function projectEdit(op: Delta, payload: unknown) {
  if (op.entityType === 'PROJECT' && op.entityId && [
    '[Project] Archive Project', '[Project] Complete Project',
    '[Project] Unarchive Project', '[Project] Reopen Project',
  ].includes(op.actionType)) return { project: op.entityId, kind: 'status' as const };
  if (op.actionType !== '[Task Shared] addTask' || op.entityType !== 'TASK') return;
  const a = (payload as {actionPayload?: {task?: {projectId?: string; repeatCfgId?: string};
    workContextId?: string; workContextType?: string}})?.actionPayload;
  if (a?.workContextType === 'PROJECT' && a.task?.projectId && a.task.projectId === a.workContextId &&
      !a.task.repeatCfgId) return { project: a.task.projectId, kind: 'add' as const };
}

function originalOutcome(before:State, op:Delta, payload:unknown, peers:[Delta,unknown][], actual:State) {
  const first=apply(before,op,payload);
  validate(first);
  let reversed=structuredClone(first);
  for (const [peer,body] of peers) reversed=apply(reversed,peer,body);
  validate(reversed);
  requireValid(outcome(reversed)===outcome(actual),'UNCONFIRMED');
  return first;
}

const legacyMisc = z.strictObject({
  actionPayload: z.strictObject({
    sectionKey: z.literal('misc'),
    isSkipSnack: z.boolean().optional(),
    sectionCfg: z.strictObject({
      isConfirmBeforeTaskDelete: z.boolean(),
      isAutoAddWorkedOnToToday: z.boolean(),
      isAutMarkParentAsDone: z.boolean(),
      isTrayShowCurrentTask: z.boolean(),
      isTurnOffMarkdown: z.boolean(),
      defaultProjectId: z.union([z.string(), z.null(), z.literal(false)]),
      taskNotesTpl: z.string(),
      isMinimizeToTray: z.boolean(),
      isConfirmBeforeExit: z.boolean(),
      isConfirmBeforeExitWithoutFinishDay: z.boolean(),
      isDisableAnimations: z.boolean(),
      startOfNextDay: z.int().min(0).max(23),
      startOfNextDayTime: z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/),
    }).partial(),
  }),
  entityChanges: z.tuple([]),
});

// The pinned v1 migration emits either tasks or misc + tasks for one wire operation.
function migrateMisc(
  config: State['globalConfig'],
  op: SuperSyncServerOperation['op'],
  payload: unknown,
  migrated: unknown,
) {
  requireValid(
    op.schemaVersion === 1 &&
      op.actionType === configAction &&
      op.opType === 'UPD' &&
      op.entityType === 'GLOBAL_CONFIG' &&
      op.entityId === 'misc' &&
      (!op.entityIds || isDeepStrictEqual(op.entityIds, ['misc'])),
    'SCHEMA',
  );
  const wrapped = legacyMisc.safeParse(payload).success;
  requireValid(wrapped || legacyMisc.shape.actionPayload.safeParse(payload).success, 'DELTA');
  requireValid(config?.misc, 'MISSING_SLICE');
  const parts = Array.isArray(migrated) ? migrated : [migrated];
  requireValid(parts.length === 1 || parts.length === 2, 'SCHEMA');
  let next = config;
  for (const [i, part] of parts.entries()) {
    const key = i === parts.length - 1 ? 'tasks' : 'misc';
    const action = wrapped ? part?.payload?.actionPayload : part?.payload;
    requireValid(
      part?.id === `${op.id}_${key}` &&
        part.schemaVersion === 4 &&
        part.entityId === key &&
        isDeepStrictEqual(part.entityIds, [key]) &&
        action?.sectionKey === key &&
        action.sectionCfg,
      'SCHEMA',
    );
    next = reduceSettings(next,action);
  }
  return next;
}

// Local recovery proof. NgRx may regenerate modified on replay; business fields must match.
function outcome(s: State, legacy = false) {
  const {
    task,
    project,
    tag,
    planner,
    note,
    taskRepeatCfg,
    simpleCounter,
    archiveYoung,
    archiveOld,
    menuTree,
  } = s;
  const canonical = JSON.stringify(
    {
      task,
      project,
      tag,
      planner,
      note,
      taskRepeatCfg,
      simpleCounter,
      archiveYoung,
      archiveOld,
      menuTree,
      ...(!legacy && { section: s.section, boards: s.boards, timeTracking: s.timeTracking, globalConfig:s.globalConfig,
        metric:s.metric,issueProvider:s.issueProvider,pluginMetadata:s.pluginMetadata,pluginUserData:s.pluginUserData,reminders:s.reminders }),
    },
    (key, value) => {
      if (key === 'modified' && typeof value === 'number') return undefined;
      if (value && typeof value === 'object' && !Array.isArray(value))
        return Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((k) => [k, value[k]]),
        );
      return value;
    },
  );
  return (legacy ? '' : 'v2:') + createHash('sha256').update(canonical).digest('hex');
}

export function connect(env: NodeJS.ProcessEnv) {
  const profile = toolProfile(env);
  const { SP_SYNC_URL, SP_SYNC_TOKEN, SP_ENCRYPTION_PASSWORD, SP_MODE } = env;
  requireValid(
    SP_SYNC_URL &&
      /^https?:\/\/[^/]/i.test(SP_SYNC_URL) &&
      !/[\s\\?#]/.test(SP_SYNC_URL) &&
      SP_SYNC_TOKEN &&
      /^[a-zA-Z0-9._~-]+$/.test(SP_SYNC_TOKEN) &&
      !SP_SYNC_TOKEN.startsWith('sp_cap_') &&
      SP_ENCRYPTION_PASSWORD &&
      SP_ENCRYPTION_PASSWORD.trim() &&
      env.NODE_TLS_REJECT_UNAUTHORIZED !== '0' &&
      ((env.SP_EXCLUSIVE_WRITER ?? 'false') === 'false' ||
        (env.SP_EXCLUSIVE_WRITER === 'true' && env.SP_ALLOW_DESTRUCTIVE_OPERATIONS === 'true')) &&
      (((!SP_MODE || SP_MODE === 'read-only') &&
        (env.SP_ALLOW_DESTRUCTIVE_OPERATIONS ?? 'false') === 'false') ||
        (SP_MODE === 'read-write' &&
          /^[a-zA-Z0-9_-]{16,64}$/.test(env.SP_CLIENT_ID ?? '') &&
          ['true', 'false'].includes(env.SP_ALLOW_DESTRUCTIVE_OPERATIONS ?? 'false'))),
    'CONFIG',
  );
  let url: URL;
  try {
    url = new URL(SP_SYNC_URL);
  } catch {
    throw new Error('CONFIG');
  }
  requireValid(
    !url.username &&
      !url.password &&
      (url.protocol === 'https:' ||
        (url.hostname === '127.0.0.1' && /^http:\/\/127\.0\.0\.1(?:[:/]|$)/i.test(SP_SYNC_URL))) &&
      process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0',
    'CONFIG',
  );
  url.pathname = url.pathname.replace(/\/$/, '') + '/api/sync/ops';
  const issued = new WeakSet<Cursor>();
  type Boundary = {
    lastProjectEdit?: { project: string; kind: 'add' | 'status'; before: Cursor['clock'] };
    root?: string;
    tip?: string;
    barrier: Cursor['clock'];
    menu: Cursor['clock'];
    data: Cursor['clock'];
    fields: Map<string, Cursor['clock']>;
    localTime: Map<string, number>;
    repair?: { seq: number; digest: string; clock: Cursor['clock']; outcome: string };
  };
  const boundaries = new WeakMap<Cursor, Boundary>();
  type Progress = {
    kind: 'bootstrap';
    progress: Cursor;
    boundary: Boundary;
    pages: number;
    remaining: number;
    expires: number;
    latest: number;
    resumes: number;
  };
  type Saved = Progress | { kind: 'committed'; cursor: Cursor; boundary: Boundary };
  type BootstrapRun = Pick<Progress, 'expires' | 'resumes'> & { saved?: Progress };
  const cache = env.SP_CHECKPOINT_DIR
    ? checkpoint<Saved>(env.SP_CHECKPOINT_DIR, url.href, env)
    : undefined;
  const anchor = (row: SuperSyncServerOperation, snapshotClock?: Cursor['clock']) =>
    createHash('sha256').update(JSON.stringify([row, snapshotClock])).digest('hex');
  const receipts = new WeakMap<Cursor, { id: string; digest: string; receivedAt: number; outcome: string }>();
  // Pinned OperationUploadService clamps future client times at server receipt + 60s.
  const digest = (op: SuperSyncServerOperation['op'], receivedAt?: number) =>
    createHash('sha256')
      .update(
        JSON.stringify([
          op.id,
          op.clientId,
          receivedAt === undefined ? op.timestamp : Math.min(op.timestamp, receivedAt + 60_000),
          op.schemaVersion,
          op.isPayloadEncrypted,
          op.repairBaseServerSeq,
          op.syncImportReason,
          Object.keys(op.vectorClock).sort().map((key) => [key, op.vectorClock[key]]),
          op.actionType,
          op.entityType,
          op.opType,
          op.entityId,
          op.entityIds ?? [op.entityId],
          op.payload,
        ]),
      )
      .digest('hex');
  const download = async (seq: number, limit = 500, budget?: { remaining: number }) => {
    requireValid(process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0', 'CONFIG');
    const response = await fetch(`${url}?sinceSeq=${seq}&limit=${limit}`, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      headers: { Authorization: `Bearer ${SP_SYNC_TOKEN}` },
    }).catch(() => {
      throw new Error('NETWORK');
    });
    if (response.status !== 200)
      throw new Error([401, 403].includes(response.status) ? 'AUTH' : 'HTTP');
    const parsed = page.safeParse(await readPage(response, undefined, budget));
    // A changed or unverifiable journal tip revokes old write cursors even if replay then fails.
    if (!parsed.success || parsed.data.gapDetected || parsed.data.latestSeq !== highWater)
      latestRoot = undefined;
    requireValid(parsed.success && parsed.data.ops.length <= limit, 'CONTRACT');
    requireValid(!parsed.data.gapDetected && Number.isSafeInteger(parsed.data.latestSeq), 'GAP');
    return parsed.data;
  };
  let latestRoot: string | undefined;
  let highWater = 0;
  let acceptedClock: Cursor['clock'] = {};
  const newBudget = () => ({ remaining: 256 * 1024 * 1024, deadline: performance.now() + 180_000, pages: 200 });
  let started = false;
  let lastSave = -Infinity;
  let checkpointStatus = cache ? 'unused' : 'disabled';
  const pull = async (previous?: Cursor, rebuild = false) => {
    const start = performance.now();
    const budget = newBudget();
    try {
      const next = await synchronize(budget, previous, rebuild);
      if (env.SP_SYNC_DIAGNOSTICS === 'true')
        console.error(JSON.stringify({ ready: true, seq: next.seq, checkpoint: checkpointStatus,
          elapsedMs: Math.round(performance.now() - start) }));
      return next;
    } catch (error) {
      if (env.SP_SYNC_DIAGNOSTICS === 'true')
        console.error(JSON.stringify({ ready: false, checkpoint: checkpointStatus,
          elapsedMs: Math.round(performance.now() - start),
          limit: error instanceof Error && error.message === 'PAGE_LIMIT'
            ? budget.pages < 0 ? 'pages' : 'deadline' : undefined }));
      throw error;
    }
  };
  const synchronize = async (budget: ReturnType<typeof newBudget>, previous?: Cursor, rebuild = false) => {
    const initial = !started;
    started = true;
    let firstPage: Awaited<ReturnType<typeof download>> | undefined;
    let bootstrap: BootstrapRun | undefined;
    if (initial && cache && !previous) {
      const bypass = rebuild || !!(await pending());
      const saved = cache.load(bypass);
      checkpointStatus = bypass ? 'bypassed' : saved ? 'rejected' : 'miss';
      if (!bypass && !store && !saved) bootstrap = { expires: Date.now() + 180_000, resumes: 0 };
      if (saved && (saved.kind === 'committed' || (saved.kind === 'bootstrap' && !store &&
          saved.resumes < 3 && saved.pages > 2 && saved.expires > Date.now()))) {
        const { boundary } = saved;
        const cursor = saved.kind === 'committed' ? saved.cursor : saved.progress;
        // The pinned server preserves sequence numbers across wipes. Verify both
        // the authoritative full-state boundary and the retained end of the prefix.
        budget.pages--;
        const root = await download(0, 1, budget);
        if (root.ops.length)
          requireValid(root.hasMore ? root.ops[0].serverSeq < root.latestSeq : root.ops[0].serverSeq === root.latestSeq, 'GAP');
        if (root.ops.length && root.latestSeq >= (saved.kind === 'bootstrap' ? saved.latest : cursor.seq) &&
            anchor(root.ops[0], root.snapshotVectorClock) === boundary.root) {
          budget.pages--;
          const tail = await download(cursor.seq - 1, 500, budget);
          if (tail.hasMore) requireValid(tail.ops.length && tail.ops.at(-1)!.serverSeq < tail.latestSeq, 'GAP');
          if (tail.ops.length && tail.latestSeq >= root.latestSeq && anchor(tail.ops[0]) === boundary.tip &&
              snapshot.safeParse(cursor.state).success) {
            validate(cursor.state);
            if (saved.kind === 'bootstrap') {
              const deadline = performance.now() + saved.expires - Date.now();
              const remaining = saved.remaining - (256 * 1024 * 1024 - budget.remaining);
              const resumes = saved.resumes + 1;
              // Charge verification and the resume attempt before using private progress.
              const charged = { ...saved, remaining, pages: saved.pages - 2, resumes };
              if (deadline <= performance.now() || remaining <= 0 || !cache.save(charged))
                return replay(undefined, undefined, undefined, budget);
              budget.deadline = Math.min(budget.deadline, deadline);
              budget.remaining = remaining;
              budget.pages = charged.pages;
              bootstrap = { expires: saved.expires, resumes, saved };
              checkpointStatus = 'resuming';
            } else {
              boundaries.set(cursor, boundary);
              issued.add(cursor);
              previous = cursor;
              checkpointStatus = 'restored';
            }
            if (tail.ops.length > 1 || !tail.hasMore)
              firstPage = { ...tail, ops: tail.ops.slice(1) };
          }
        }
      }
    }
    const next = await replay(previous, undefined, undefined, budget, firstPage, bootstrap);
    if (cache && next.seq !== previous?.seq && performance.now() - lastSave >= 30_000) {
      lastSave = performance.now();
      if (!cache.save({ kind: 'committed', cursor: next, boundary: boundaries.get(next)! })) checkpointStatus = 'save_failed';
    }
    return next;
  };
  const replay = async (
    previous?: Cursor,
    requiredRepair?: {digest:string; latestSeq:number; clock:Cursor['clock']},
    retry?: {op:SuperSyncServerOperation['op'];payload:unknown;proof:string;seq:number},
    budget = newBudget(),
    firstPage?: Awaited<ReturnType<typeof download>>,
    bootstrapRun?: BootstrapRun,
  ): Promise<Cursor> => {
    requireValid(!previous || issued.has(previous), 'CONFIG');
    const base = previous ?? bootstrapRun?.saved?.progress;
    let seq = base?.seq ?? 0;
    let localCompletion = base?.localCompletion;
    let receivedAt = base?.receivedAt;
    let state = base?.state;
    const seen = new Set(base?.seen);
    let clock = base?.clock ?? {};
    const saved = previous ? boundaries.get(previous) : bootstrapRun?.saved?.boundary;
    let nextSave = performance.now() + 5000;
    let rootAnchor = saved?.root;
    let tip = saved?.tip;
    let lastProjectEdit = saved?.lastProjectEdit;
    let barrier = saved?.barrier ?? clock;
    let menu = saved?.menu ?? clock;
    const data = { ...(saved?.data ?? clock) };
    const fields = new Map(saved?.fields);
    const localTime = new Map(saved?.localTime);
    let repair = saved?.repair;
    const head = await pending();
    let beforeConcurrent: State | undefined;
    const concurrent: [Delta, unknown][] = [];
    let beforeClock: Cursor['clock'] | undefined;
    let observed = previous && receipts.get(previous);
    if (observed?.id !== head?.id) observed = undefined;
    while (firstPage || budget.pages-- > 0) {
      requireValid(performance.now() < budget.deadline, 'PAGE_LIMIT');
      const { ops, latestSeq, hasMore, snapshotVectorClock } = firstPage ?? await download(seq, 500, budget);
      firstPage = undefined;
      if (cache && ops.length) {
        if (!seq) rootAnchor = anchor(ops[0], snapshotVectorClock);
        tip = anchor(ops[ops.length - 1]);
      }
      for (const { serverSeq, op, receivedAt: timestamp } of ops) {
        requireValid(performance.now() < budget.deadline, 'PAGE_LIMIT');
        requireValid(Number.isSafeInteger(timestamp) && timestamp >= 0, 'CONTRACT');
        receivedAt = timestamp;
        const fullState =
          op.entityType === 'ALL' &&
          op.actionType === '[SP_ALL] Load(import) all data' &&
          ['SYNC_IMPORT', 'BACKUP_IMPORT', 'REPAIR'].includes(op.opType);
        const bootstrap = !state && seq === 0 && fullState;
        const snapshotClock = bootstrap ? snapshotVectorClock : undefined;
        if (fullState && op.opType === 'REPAIR') {
          requireValid(op.repairBaseServerSeq === serverSeq - 1, 'GAP');
          if (previous) {
            // Read the authoritative snapshot clock, absent on a retained incremental prefix.
            requireValid(serverSeq > seq && serverSeq <= latestSeq && !seen.has(op.id), 'ORDER');
            return replay(undefined,{digest:digest(op),latestSeq,clock},undefined,budget);
          }
        }
        // The official server can omit a superseded prefix only at a full-state boundary.
        if (bootstrap && serverSeq > 1) {
          requireValid(
            Number.isSafeInteger(serverSeq) &&
              snapshotClock &&
              snapshotClock[op.clientId] >= op.vectorClock[op.clientId],
            'GAP',
          );
          seq = serverSeq - 1;
        }
        requireValid(serverSeq === seq + 1 && !seen.has(op.id), 'ORDER');
        requireValid(
          Number.isInteger(op.schemaVersion) && op.schemaVersion >= 1 && op.schemaVersion <= 4,
          'SCHEMA',
        );
        requireValid(op.isPayloadEncrypted === true && typeof op.payload === 'string', 'E2EE');
        requireValid(
          Number.isSafeInteger(op.vectorClock[op.clientId]) && op.vectorClock[op.clientId] > 0,
          'CLOCK',
        );
        const next = { ...op.vectorClock };
        if (snapshotClock)
          for (const [id, n] of Object.entries(snapshotClock)) {
            requireValid(Number.isSafeInteger(n) && n >= 0, 'CLOCK');
            next[id] = Math.max(next[id] ?? 0, n);
          }
        requireValid(
          Object.values(next).every((v) => Number.isSafeInteger(v) && v >= 0) &&
            next[op.clientId] > (clock[op.clientId] ?? 0),
          'CLOCK',
        );
        let payload: unknown;
        try {
          payload = parseJson(await decrypt(op.payload, SP_ENCRYPTION_PASSWORD));
        } catch {
          throw new Error('DECRYPT');
        }
        let migratedConfig: State['globalConfig'];
        if (op.schemaVersion < 4) {
          if (bootstrap) {
            const migrated = migrateState(payload, op.schemaVersion, 4);
            requireValid(migrated.success, 'SCHEMA');
            payload = migrated.data;
          } else {
            // Older deletes do not have v4 delete-wins semantics. Never upgrade the marker.
            requireValid(op.actionType !== '[Task Shared] deleteProject', 'SCHEMA');
            const migrated = migrateOperation({ ...op, payload }, 4);
            requireValid(migrated.success && migrated.data, 'SCHEMA');
            if (!isDeepStrictEqual(migrated.data, { ...op, payload, schemaVersion: 4 }))
              migratedConfig = migrateMisc(state?.globalConfig, op, payload, migrated.data);
          }
        }
        // A project move reads current membership, not the embedded copies'
        // titles, notes or time. Two moves can both append to the same list.
        const {keys,moving,commutative,additive,replacement}=taskEdit(op,payload);
        const observes = (v: Cursor['clock']) =>
          Object.entries(v).every(([k, value]) => (next[k] ?? 0) >= value);
        // A tree reorder only reads menu membership. Independent task/note edits
        // may have reached the server while SP was persisting the new order.
        const tree = op.entityType === 'MENU_TREE';
        // SP stores title and visibility on the project, not in the menu tree.
        const presentation = op.entityType === 'PROJECT' &&
          (op.actionType === '[Project] Update Project' || op.actionType === '[Project] Toggle hide from menu');
        const membership = !presentation && ['ALL', 'PROJECT', 'TAG'].includes(op.entityType);
        const independent = presentation || op.entityType === 'TASK' || op.entityType === 'NOTE';
        // A status flag and one adjacent task insertion touch disjoint project fields.
        // Both must observe the entire common prefix. Never relax the next barrier.
        const edit = projectEdit(op, payload);
        const pair = edit && lastProjectEdit && edit.project === lastProjectEdit.project &&
          edit.kind !== lastProjectEdit.kind && observes(lastProjectEdit.before);
        lastProjectEdit = edit && observes(clock) ? { ...edit, before: clock } : undefined;
        if (head?.seq !== undefined && seq >= head.seq && op.id !== head.id && !observed) {
          const projectPeer = seq === head.seq && edit && (edit.kind === 'status'
            ? head.name === 'create_task'
            : ['archive_project','complete_project','unarchive_project','reopen_project'].includes(head.name));
          if ((commutative || tree || projectPeer) && concurrent.length < 20) {
            if (seq === head.seq) {
              beforeConcurrent = structuredClone(state);
              beforeClock=clock;
            }
            if (beforeConcurrent) concurrent.push([op, payload]);
          } else beforeConcurrent = undefined;
        }
        if (!pair && !observes(tree ? menu : commutative ? barrier : independent ? data : clock)) {
          if (cascades(op)) {
            const own = head?.id === op.id && op.clientId === clientId &&
              head.matches(op, timestamp);
            throw new CascadeConflict(serverSeq, own ? op.id : undefined);
          }
          throw Error('CLOCK');
        }
        if (!tree) for (const [k, v] of Object.entries(next)) data[k] = Math.max(data[k] ?? 0, v);
        if (tree || membership) menu = next;
        for (const k of keys) {
          const field = JSON.stringify([op.entityId, k]);
          requireValid(observes(fields.get(field) ?? {}), 'CLOCK');
          fields.set(field, next);
        }
        if (moving) {
          requireValid(observes(fields.get('projectMove') ?? {}), 'CLOCK');
          fields.set('projectMove', next);
        }
        if (additive || replacement) {
          // A correction must observe every earlier delta to the same tree. Deltas may commute.
          const root = state?.task.entities[op.entityId!]?.parentId ?? op.entityId;
          const all = JSON.stringify([root,'time']);
          const lastSet = JSON.stringify([root,'setTime']);
          requireValid(observes(fields.get(replacement ? all : lastSet) ?? {}), 'CLOCK');
          const frontier = { ...fields.get(all) };
          for (const [k,v] of Object.entries(next)) frontier[k] = Math.max(frontier[k] ?? 0,v);
          fields.set(all,frontier);
          if (replacement) fields.set(lastSet,next);
        }
        if (!commutative && !tree) {
          barrier = pair ? { ...data } : next;
          fields.clear();
        }
        if (bootstrap) {
          if (requiredRepair) {
            requireValid(digest(op)===requiredRepair.digest && latestSeq>=requiredRepair.latestSeq,'GAP');
            requireValid(observes(requiredRepair.clock),'CLOCK');
          }
          if (store && serverSeq>=highWater) requireValid(observes(acceptedClock),'CLOCK');
          const result = snapshot.safeParse(payload);
          requireValid(result.success, 'SNAPSHOT');
          state = result.data;
          validate(state);
          if (op.opType === 'REPAIR')
            repair = { seq: serverSeq, digest: digest(op), clock: next, outcome: outcome(state) };
        } else if (state) {
          if (state === previous?.state) state = structuredClone(state);
          state = migratedConfig
            ? { ...state, globalConfig: migratedConfig }
            : apply(state, op, payload);
        } else throw new Error('UNSUPPORTED');
        localCompletion = op.clientId===clientId && op.actionType==='[Task Shared] updateTask' &&
          (payload as {actionPayload?:{task?:{changes?:{isDone?:boolean}}}})?.actionPayload?.task?.changes?.isDone===true
          ? op.entityId : undefined;
        // SP time deltas carry no timer session ID. An older local backup cannot disambiguate a stop.
        if (additive && op.clientId === clientId && op.entityId) localTime.set(op.entityId, serverSeq);
        seen.add(op.id);
        // Capture the pending operation's result before later journal entries change it.
        if (op.clientId === clientId && op.id === head?.id) {
          // A failed post-check may have left the caller's cursor partway through the peers.
          if (previous && previous.seq > head.seq!) return replay(undefined,undefined,undefined,budget);
          let isolated = state;
          if (beforeConcurrent && (commutative || (pair && concurrent.length === 1) ||
              (independent && concurrent.every(([peer])=>peer.entityType==='MENU_TREE'))) &&
              !(additive && absoluteTime(head.name))) {
            // Confirm the original business result only when both serializations
            // converge. Keep the actual journal order and all peer edits in RAM.
            isolated = originalOutcome(beforeConcurrent,op,payload,concurrent,state);
          }
          observed = { id: op.id, digest: digest(op), receivedAt: timestamp, outcome: outcome(isolated,head.legacy) };
        }
        clock = { ...clock };
        for (const [key, value] of Object.entries(next))
          clock[key] = Math.max(clock[key] ?? 0, value);
        seq = serverSeq;
      }
      requireValid(hasMore ? ops.length && seq < latestSeq : seq === latestSeq, 'GAP');
      if (hasMore && bootstrapRun && cache && state && receivedAt !== undefined &&
          performance.now() >= nextSave && performance.now() + 1000 < budget.deadline && budget.pages > 2) {
        // A page can end between related operations. Skip unsafe cuts without
        // changing continuous replay, and never issue this intermediate cursor.
        nextSave = performance.now() + 5000;
        try {
          if (snapshot.safeParse(state).success) {
            validate(state);
            const persisted = cache.save({
              kind: 'bootstrap', progress: { state, seq, clock, seen, receivedAt, localCompletion },
              boundary: { barrier, menu, data, fields, repair, localTime, root: rootAnchor, tip, lastProjectEdit },
              pages: budget.pages, remaining: budget.remaining, latest: latestSeq,
              expires: bootstrapRun.expires, resumes: bootstrapRun.resumes,
            });
            if (persisted && env.SP_SYNC_DIAGNOSTICS === 'true')
              console.error(JSON.stringify({ ready: false, bootstrapSeq: seq, latestSeq, checkpoint: 'bootstrap' }));
          }
        } catch { /* An incomplete relationship can be valid by the end of replay. */ }
      }
      if (!hasMore) {
        requireValid(state, 'NO_BASE');
        if (seq !== (previous?.seq ?? 0))
          requireValid(snapshot.safeParse(state).success, 'SNAPSHOT');
        validate(state);
        requireValid(receivedAt !== undefined, 'CONTRACT');
        if (retry) {
          // A lost request can be retried unchanged only if its original base and
          // both application orders can still be proven from the retained journal.
          const {op,payload}=retry;
          requireValid(clientId && head?.id===op.id && !seen.has(op.id) && beforeConcurrent &&
            beforeClock && head.seq===retry.seq && concurrent.length===seq-retry.seq &&
            isDeepStrictEqual(op.vectorClock,{...beforeClock,[clientId]:(beforeClock[clientId]??0)+1}) &&
            (clock[clientId]??0)===(beforeClock[clientId]??0),'CONFLICT');
          const edit=taskEdit(op,payload);
          requireValid(edit.commutative && !edit.moving && !edit.replacement && !absoluteTime(head.name) &&
            concurrent.every(([peer,body])=>{
              const other=taskEdit(peer,body);
              if (other.replacement && edit.additive) return false;
              return op.entityId!==peer.entityId || other.keys.every(k=>!edit.keys.includes(k));
            }),'CONFLICT');
          const proposed=apply(structuredClone(state),op,payload);
          validate(proposed);
          const original=originalOutcome(beforeConcurrent,op,payload,concurrent,proposed);
          requireValid(outcome(original)===retry.proof,'UNCONFIRMED');
        }
        if (store && (seq < highWater || !Object.entries(acceptedClock).every(([k,n])=>clock[k]>=n))) {
          throw Error('CLOCK');
        }
        const cursor = { state, seq, clock, seen, receivedAt, ...(localCompletion && {localCompletion}) };
        issued.add(cursor);
        boundaries.set(cursor, { barrier, menu, data, fields, repair, localTime, root: rootAnchor, tip, lastProjectEdit });
        latestRoot = seen.values().next().value;
        acceptedClock = {...clock};
        highWater = Math.max(highWater, seq);
        if (observed) receipts.set(cursor, observed);
        return cursor;
      }
    }
    throw new Error('PAGE_LIMIT');
  };
  const clientId = env.SP_CLIENT_ID;
  const store = SP_MODE === 'read-write' ? outbox(env, url.href) : undefined;
  const destructive = env.SP_ALLOW_DESTRUCTIVE_OPERATIONS === 'true';
  const exclusive = env.SP_EXCLUSIVE_WRITER === 'true';
  function authorize(
    base: Cursor,
    name: string,
    op: { opType: string; actionType: string; id?: string },
    payload?: unknown,
  ) {
    requireValid(issued.has(base) && store && clientId, 'CONFIG');
    requireValid(base.seq === highWater && latestRoot === base.seen.values().next().value, 'OUTBOX');
    requireValid(Object.hasOwn(writers, name) && profile.has(name), 'FORBIDDEN');
    if (!destructive && op.actionType === '[Simple Counter] Set SimpleCounter Counter For Date') {
      requireValid(name === 'increment_habit', 'FORBIDDEN');
      if (payload && !(op.id && base.seen.has(op.id))) {
        const {id, date, newVal} = (payload as {actionPayload:{id:string;date:string;newVal:number}}).actionPayload;
        const counter = base.state.simpleCounter?.entities[id];
        requireValid(counter && newVal === (counter.countOnDay[date] ?? 0) + 1, 'FORBIDDEN');
      }
    }
    const repeat = (payload as { actionPayload?: { taskRepeatCfg?: { changes?: object } } })
      ?.actionPayload?.taskRepeatCfg;
    const task = (payload as { actionPayload?: { task?: { changes?: object } } })?.actionPayload?.task;
    requireValid(
      destructive ||
        (!writers[name as keyof typeof writers].destructive &&
           op.opType !== 'DEL' &&
           op.actionType !== '[Task Shared] moveToArchive' &&
           op.actionType !== '[TimeTracking] Update Work Context Data' &&
           op.actionType !== '[TaskAttachment] Delete TaskAttachment' &&
           op.actionType !== '[Task] Remove time spent' &&
           op.actionType !== '[Task] RoundTimeSpentForDay' &&
           !Object.hasOwn(task?.changes ?? {}, 'timeSpentOnDay') &&
          !Object.hasOwn(repeat?.changes ?? {}, 'deletedInstanceDates')),
      'FORBIDDEN',
    );
  }
  function queuedRequest(body: string) {
    try {
      const raw = parseJson(body);
      const request = upload.parse(raw);
      const op = SuperSyncOperationSchema.parse(request.ops[0]);
      requireValid(
        isDeepStrictEqual(raw, request) &&
          op.entityId &&
          request.clientId === clientId &&
          request.ops.length === 1 &&
          request.requestId &&
          Number.isSafeInteger(request.lastKnownServerSeq) &&
          request.lastKnownServerSeq! > 0 &&
          op.clientId === clientId &&
          op.schemaVersion === 4 &&
          op.isPayloadEncrypted &&
          typeof op.payload === 'string' &&
          ['CRT', 'UPD', 'DEL', 'MOV'].includes(op.opType) &&
          Object.values(op.vectorClock).every(n=>Number.isSafeInteger(n) && n>=0) &&
          op.vectorClock[clientId] > 0,
        'OUTBOX',
      );
      return { request, op };
    } catch {
      throw Error('OUTBOX');
    }
  }
  async function queuedPayload(ciphertext: unknown) {
    try {
      return parseJson(await decrypt(String(ciphertext), SP_ENCRYPTION_PASSWORD!));
    } catch {
      throw Error('OUTBOX');
    }
  }
  async function prepare(
    base: Cursor,
    change: Change,
    intent: Intent,
    expected: State,
    timer?: string,
    queued = false,
  ) {
    const name = intent.name;
    authorize(base, name, change, change.payload);
    requireValid(exclusive || !cascades(change), 'EXCLUSIVE_REQUIRED');
    requireValid(destructive || name!=='stop_timer' || intent.input.endedAt===undefined,'FORBIDDEN');
    requireValid(clientId && store, 'CONFIG');
    requireValid(!queued || name === 'create_task', 'FORBIDDEN');
    if (change.actionType === '[Task Shared] moveToArchive') {
      const days = archiveSessionDays(base.state);
      requireValid(isDeepStrictEqual(days, intent.input.sessionDays ?? []), 'FORBIDDEN');
    }
    const vectorClock = advance(base, clientId);
    const id = uuidv7();
    const { payload, ...meta } = change;
    const op = {
      ...meta,
      entityIds: meta.entityIds ?? [meta.entityId],
      id,
      clientId,
      timestamp: Date.now(),
      schemaVersion: 4,
      vectorClock,
      isPayloadEncrypted: true,
      payload: await encrypt(JSON.stringify(payload), SP_ENCRYPTION_PASSWORD!),
    };
    const body = JSON.stringify(
      upload.parse({
        clientId,
        ops: [op],
        requestId: crypto.randomUUID(),
        lastKnownServerSeq: base.seq,
      }),
    );
    requireValid((name === 'stop_timer') === Boolean(timer), 'OUTBOX');
    const active = await store.timer();
    const root = base.seen.values().next().value!;
    if (active) {
      requireValid(timerMatches(base,active.value) ||
        (!timer && active.value.root === root && op.entityId !== active.value.id), 'OUTBOX');
      requireValid(timer || op.entityId !== active.value.id ||
        op.actionType !== '[TimeTracking] Sync time spent', 'CONFLICT');
      requireTimerTarget(expected, active.value.id);
    }
    if (timer)
      requireValid(
        active?.sealed === timer &&
          active.value.sessionId === intent.input.sessionId &&
          active.value.id === op.entityId &&
          op.actionType === '[TimeTracking] Sync time spent',
        'OUTBOX',
      );
    const proof = outcome(expected);
    const sealed = await store.save(
      {
        intent: { name, input: intent.input, ...(intent.batch && {batch:intent.batch}) },
        body,
        root,
        prepared: queued,
        ...(checkMembership(op) && {unclaimed:true}),
        outcome: proof,
      },
      timer ?? active?.sealed,
    );
    return {
      id,
      submit: () => {
        requireValid(!queued, 'PENDING');
        return transmit(base, body, sealed, name, proof);
      },
    };
  }
  async function send(base: Cursor, change: Change, intent: Intent, expected: State) {
    return (await prepare(base, change, intent, expected)).submit();
  }
  function timerMatches(base:Cursor, timer:import('./outbox').Timer) {
    const last = boundaries.get(base)?.localTime.get(timer.id);
    if (last && (!timer.proof || last > timer.proof.seq)) return false;
    if (timer.root===base.seen.values().next().value) return true;
    const repair=boundaries.get(base)?.repair;
    return !!(repair && timer.proof && repair.seq===timer.proof.seq+1 &&
      repair.outcome===timer.proof.outcome &&
      Object.entries(timer.proof.clock).every(([k,n])=>repair.clock[k]>=n));
  }
  async function settle(sealed:string, stop:boolean, next:Cursor, op:SuperSyncServerOperation['op']) {
    try {
      if (stop) await store!.confirmStop(sealed);
      else requireValid(await store!.accept(sealed,op.entityId!,op.id),'OUTBOX');
    } catch (error) {
      if (!(error instanceof Error) || !['OUTBOX','CONFIG'].includes(error.message)) throw error;
      // The receipt is proven even if a different process already replaced the head.
      throw new AppliedRefresh(next,op.id,op.entityId!,'APPLIED_OUTBOX');
    }
  }
  async function resolveRejection(next:Cursor, sealed:string, value:Pending):Promise<never> {
    const refusal=value.rejection;
    const {request,op}=queuedRequest(value.body);
    requireValid(store && clientId && refusal && Number.isSafeInteger(refusal.through) &&
      next.seq>=refusal.through && next.seen.values().next().value===value.root && !next.seen.has(op.id),
      'UNCONFIRMED');
    const retry=refusal.retry;
    if (retry && refusal.code==='CONFLICT' && retry.seq===next.seq &&
        isDeepStrictEqual(retry.clock,next.clock) && retry.outcome===outcome(next.state)) {
      // Only a proven commuting edit, definitively refused on this exact revision, may advance its clock.
      const payload=await queuedPayload(op.payload);
      const edit=taskEdit(op,payload);
      const name=value.intent.name;
      requireValid((name==='update_task' && edit.keys.length && edit.commutative && !edit.replacement) ||
        (edit.additive && (name==='stop_timer' || name==='add_time_spent')), 'CONFLICT');
      const expected=apply(structuredClone(next.state),op,payload);
      validate(expected);
      const updated={
        ...value, rejection:undefined,
        body: JSON.stringify(upload.parse({
          ...request, lastKnownServerSeq: next.seq, requestId: crypto.randomUUID(),
          ops: [{ ...op, vectorClock: advance(next, clientId) }],
        })),
        outcome:outcome(expected),
      };
      const claimed=await store.replace(sealed,updated);
      const result=await transmit(next,updated.body,claimed,name,updated.outcome);
      await result.confirm();
      throw new AppliedRefresh(result.next,op.id,op.entityId!);
    }
    requireValid(store.confirmed(sealed),'OUTBOX');
    throw Error(refusal.code);
  }
  async function transmit(
    base: Cursor,
    body: string,
    sealed: string,
    name: string,
    proof: string,
  ) {
    const { request, op } = queuedRequest(body);
    requireValid(uploadable(op.vectorClock), 'CLOCK');
    const id = op.id;
    const stop = name === 'stop_timer';
    authorize(base, name, op);
    requireValid(exclusive || !cascades(op), 'EXCLUSIVE_REQUIRED');
    requireValid(store && clientId && store.isCurrent(sealed), 'OUTBOX');
    const delayed=request.lastKnownServerSeq!<base.seq;
    if (delayed) {
      requireValid(base.seq-request.lastKnownServerSeq!<=20 && !base.seen.has(id),'CONFLICT');
      const current=await replay(undefined,undefined,{
        op,payload:await queuedPayload(op.payload),proof,seq:request.lastKnownServerSeq!,
      });
      requireValid(current.seq===base.seq && outcome(current.state)===outcome(base.state),'CONFLICT');
      authorize(base,name,op);
      requireValid(store.isCurrent(sealed),'OUTBOX');
    } else requireValid(
      request.lastKnownServerSeq === base.seq && !base.seen.has(id) &&
        isDeepStrictEqual(op.vectorClock, {
          ...base.clock,
          [clientId]: (base.clock[clientId] ?? 0) + 1,
        }),
      'CONFLICT',
    );
    if (checkMembership(op)) {
      const head=await store.load();
      requireValid(head?.sealed===sealed,'OUTBOX');
      // lastKnownServerSeq is not a CAS. Check the tip again immediately before claiming the POST.
      const tip=await download(base.seq,1);
      if (tip.latestSeq!==base.seq || tip.hasMore || tip.ops.length) {
        if (head.value.unclaimed) requireValid(store.confirmed(sealed),'OUTBOX');
        throw Error('CONFLICT');
      }
      if (head.value.unclaimed) sealed=await store.replace(sealed,{...head.value,unclaimed:false});
      requireValid(store.isCurrent(sealed),'OUTBOX');
    }
    requireValid(process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0', 'CONFIG');
    let rejection: Pending['rejection'];
    try {
      const r = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: { Authorization: `Bearer ${SP_SYNC_TOKEN}`, 'Content-Type': 'application/json' },
        body,
      });
      if (r.status === 401 || r.status === 403) throw Error('AUTH');
      if (!r.ok) throw Error('HTTP');
      const reply = ack.parse(await readPage(r));
      const result = reply.results[0];
      requireValid(reply.results.length === 1 && result.opId === id, 'CONTRACT');
      if (!result.accepted) {
        const code = result.errorCode ?? '';
        requireValid(Number.isSafeInteger(reply.latestSeq) && reply.latestSeq>=request.lastKnownServerSeq!,'CONTRACT');
        if (code === 'CONFLICT_CONCURRENT' || code === 'CONFLICT_SUPERSEDED') rejection = {
          code:'CONFLICT',through:reply.latestSeq,
          ...(delayed && {retry:{seq:base.seq,clock:base.clock,outcome:outcome(base.state)}}),
        };
        else if (code === 'VALIDATION' || (Object.hasOwn(SUPER_SYNC_ERROR_CODES, code) &&
          /^(VALIDATION_FAILED|INVALID_.*|MISSING_ENTITY_ID|PAYLOAD_TOO_LARGE)$/.test(code)))
          rejection = {code:'REJECTED',through:reply.latestSeq};
      }
      if (result.accepted) requireValid(result.serverSeq !== undefined, 'CONTRACT');
    } catch (e) {
      if (e instanceof Error && ['AUTH', 'REJECTED', 'CONFLICT'].includes(e.message)) throw e;
      // Reconcile an interrupted POST by its original ID, never by creating a second operation.
    }
    let refused:Pending|undefined;
    if (rejection) {
      const head=await store.load();
      requireValid(head?.sealed===sealed,'OUTBOX');
      refused={...head.value,rejection};
      sealed=await store.replace(sealed,refused);
    }
    const next = await pull(delayed ? undefined : base).catch((error) => {
      if (error instanceof CascadeConflict) throw error;
      throw Error('UNCONFIRMED');
    });
    if (refused && !next.seen.has(id)) return resolveRejection(next,sealed,refused);
    const receipt = receipts.get(next);
    requireValid(
      receipt?.id === id && receipt.digest === digest(op, receipt.receivedAt) && receipt.outcome === proof,
      'UNCONFIRMED',
    );
    if (next.seq !== request.lastKnownServerSeq! + 1) {
      await settle(sealed, stop, next, op);
      throw new AppliedRefresh(next,id,op.entityId!);
    }
    return { next, id, confirm: () => settle(sealed, stop, next, op) };
  }
  async function pending() {
    const saved = await store?.load();
    if (!saved) return;
    const {
      value: { body, intent, root },
      sealed,
    } = saved;
    requireValid(
      intent &&
        typeof intent.name === 'string' &&
        Object.hasOwn(writers, intent.name) &&
        typeof root === 'string' &&
        root &&
        (saved.value.prepared === undefined || typeof saved.value.prepared === 'boolean'),
      'OUTBOX',
    );
    const stop = intent.name === 'stop_timer';
    const { request, op } = queuedRequest(body);
    // Alpha.2 saves a bare digest. Keep that proof only for its original journal.
    const legacy = /^[0-9a-f]{64}$/.test(saved.value.outcome ?? '');
    return {
      id: op.id,
      legacy,
      batch: intent.batch,
      entityId: op.entityId,
      seq: request.lastKnownServerSeq,
      name: intent.name,
      observesStop: (cursor: Cursor, sessionId: string) => {
        const receipt = receipts.get(cursor);
        return stop && intent.input.sessionId === sessionId && receipt?.id === op.id &&
          receipt.digest === digest(op, receipt.receivedAt) && receipt.outcome === saved.value.outcome;
      },
      prepared: !!saved.value.prepared,
      matches: (row: SuperSyncServerOperation['op'], receivedAt: number) =>
        digest(row) === digest(op, receivedAt),
      cancelTask(base: Cursor) {
        authorize(base,intent.name,op);
        requireValid(destructive,'FORBIDDEN');
        requireValid(saved.value.prepared && intent.name==='create_task' &&
          op.actionType==='[Task Shared] addTask' && op.opType==='CRT' && op.entityType==='TASK' &&
          !base.seen.has(op.id),'CONFLICT');
        // A simultaneous push first replaces this exact sealed row.
        requireValid(store!.confirmed(sealed),'CONFLICT');
      },
      async rebaseTask(base: Cursor) {
        authorize(base, intent.name, op);
        const newRoot = base.seen.values().next().value!;
        const repair = boundaries.get(base)?.repair;
        if (root !== newRoot) {
          const active=await store!.timer();
          requireValid(
            repair &&
              repair.seq === request.lastKnownServerSeq! + 1 &&
              Object.entries(op.vectorClock).every(([k, n]) =>
                k === clientId ? (repair.clock[k] ?? 0) === n - 1 : repair.clock[k] >= n,
              ) &&
              (!active || timerMatches(base,active.value)),
            'OUTBOX',
          );
        }
        requireValid(
          saved.value.prepared &&
            intent.name === 'create_task' &&
            op.opType === 'CRT' &&
            op.entityType === 'TASK' &&
            op.actionType === '[Task Shared] addTask' &&
            op.clientId === clientId &&
            clientId &&
            op.entityId &&
            !base.seen.has(op.id) &&
            base.seq > request.lastKnownServerSeq!,
          'CONFLICT',
        );
        const project = base.state.project.entities[String(intent.input.projectId)];
        requireValid(
          project?.taskIds &&
            !project.isDone &&
            !project.isArchived &&
            !base.state.task.entities[op.entityId] &&
            !base.state.archiveYoung?.task.entities[op.entityId] &&
            !base.state.archiveOld?.task.entities[op.entityId],
          'REFERENCE',
        );
        const payload = await queuedPayload(op.payload);
        const expected = apply(structuredClone(base.state), op, payload);
        validate(expected);
        const proof = outcome(expected);
        if (root !== newRoot) requireValid(proof === saved.value.outcome, 'CONFLICT');
        const vectorClock = advance(base, clientId);
        const updated = upload.parse({
          ...request,
          lastKnownServerSeq: base.seq,
          ops: [{ ...op, vectorClock }],
        });
        await store!.replace(sealed, {
          ...saved.value,
          root: newRoot,
          outcome: proof,
          body: JSON.stringify(updated),
          intent: { ...intent, input: { ...intent.input, expectedSeq: base.seq } },
        });
      },
      async resume(base: Cursor, requested?: Intent) {
        const payload = await queuedPayload(op.payload);
        authorize(base, intent.name, op, payload);
        requireValid(destructive || !stop || intent.input.endedAt===undefined,'FORBIDDEN');
        requireValid(store && store.isCurrent(sealed), 'OUTBOX');
        requireValid(!requested || (!saved.value.prepared && isDeepStrictEqual(intent, requested)), 'PENDING');
        if (root !== base.seen.values().next().value) {
          const repair = boundaries.get(base)?.repair;
          requireValid(repair && saved.value.prepared === false, 'OUTBOX');
          // A clock or matching state alone cannot identify the original operation.
          const since = request.lastKnownServerSeq!;
          requireValid(
            repair.seq === since + 2 &&
              !base.seen.has(op.id) &&
              repair.outcome === saved.value.outcome &&
              Object.entries(op.vectorClock).every(([k, n]) => repair.clock[k] >= n),
            'UNCONFIRMED',
          );
          const { ops, latestSeq, hasMore } = await download(since, 2);
          const [original, snapshot] = ops;
          requireValid(
            latestSeq === base.seq &&
              hasMore === (latestSeq > repair.seq) &&
              original?.serverSeq === since + 1 &&
              digest(original.op) === digest(op, original.receivedAt) &&
              snapshot?.serverSeq === repair.seq &&
              digest(snapshot.op) === repair.digest,
            'UNCONFIRMED',
          );
          await settle(sealed, stop, base, op);
          throw new AppliedRefresh(base,op.id,op.entityId!);
        }
        if (base.seen.has(op.id)) {
          const receipt = receipts.get(base);
          requireValid(
            receipt?.id === op.id &&
              receipt.digest === digest(op, receipt.receivedAt) &&
              receipt.outcome === saved.value.outcome,
            'UNCONFIRMED',
          );
          if (base.seq !== request.lastKnownServerSeq! + 1) {
            await settle(sealed, stop, base, op);
            throw new AppliedRefresh(base,op.id,op.entityId!);
          }
          return { next: base, id: op.id, confirm: () => settle(sealed, stop, base, op) };
        }
        requireValid(saved.value.outcome, 'OUTBOX');
        if (saved.value.rejection) return resolveRejection(base,sealed,saved.value);
        if (saved.value.unclaimed && request.lastKnownServerSeq!<base.seq) {
          requireValid(store.confirmed(sealed),'OUTBOX');
          throw Error('CONFLICT');
        }
        // Older heads can still be reconciled, but cannot safely race a new child edit or timer delta.
        requireValid(!(op.actionType === '[Task Shared] deleteTask' && payload?.actionPayload?.task?.subTaskIds?.length) &&
          !(absoluteTime(intent.name) && op.actionType === '[TimeTracking] Sync time spent'), 'CONFLICT');
        if (request.lastKnownServerSeq! < base.seq) {
          requireValid(!requested && saved.value.prepared===false && !legacy,'CONFLICT');
          return transmit(base,body,sealed,intent.name,saved.value.outcome);
        }
        requireValid(request.lastKnownServerSeq === base.seq, 'CONFLICT');
        requireValid(uploadable(op.vectorClock), 'CLOCK');
        const expected = apply(structuredClone(base.state), op, payload);
        validate(expected);
        requireValid(outcome(expected,legacy) === saved.value.outcome, 'UNCONFIRMED');
        // Claim the prepared head before any POST. A stale rebase must lose this race.
        const claimed = saved.value.prepared
          ? await store!.replace(sealed, { ...saved.value, prepared: false })
          : sealed;
        return transmit(base, body, claimed, intent.name, saved.value.outcome);
      },
    };
  }
  return Object.assign(pull, {
    startBatch: store?.startBatch,
    loadBatch: store?.loadBatch,
    checkpointStatus: () => checkpointStatus,
    allowsTool: (name: string) => profile.has(name),
    send,
    pending,
    prepare,
    timer: store?.timer,
    timerMatches,
    start: store && ((timer:import('./outbox').Timer,base?:Cursor) =>
      store.start(base ? {...timer,proof:{seq:base.seq,clock:base.clock,outcome:outcome(base.state)}} : timer)),
    cancel: store?.cancel,
  });
}
