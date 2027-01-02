import { afterEach, expect, test, vi } from 'vitest';
import { applyArchive, makeArchive } from '../src/archive';
import { commands, type Change } from '../src/commands';
import { queries } from '../src/queries';
import { apply, snapshot, type State } from '../src/state';

afterEach(() => vi.restoreAllMocks());

const tracking = { project: {}, tag: {} };
const task = {
  id: 'a',
  title: 'Leaf',
  created: 1,
  modified: 2,
  projectId: 'p',
  isDone: true,
  doneOn: 2,
  timeEstimate: 0,
  timeSpent: 3,
  timeSpentOnDay: { '2026-01-01': 3 },
  tagIds: [],
  subTaskIds: [],
  attachments: [],
};
function fixture() {
  return snapshot.parse(
    structuredClone({
      task: { ids: ['a', 'b'], entities: { a: task, b: { ...task, id: 'b' } } },
      project: {
        ids: ['p'],
        entities: {
          p: {
            id: 'p',
            title: 'Project',
            taskIds: ['a', 'b'],
            backlogTaskIds: [],
          },
        },
      },
      tag: { ids: [], entities: {} },
      planner: { days: {} },
      section: { ids: [], entities: {} },
      timeTracking: tracking,
      archiveYoung: {
        task: { ids: ['z'], entities: { z: { ...task, id: 'z' } } },
        timeTracking: tracking,
      },
      archiveOld: { task: { ids: [], entities: {} }, timeTracking: tracking },
    }),
  );
}

test('bulk archive declares roots before children and rejects partial footprints', () => {
  const s = family();
  const args = {expectedSeq:1,id:'a',additionalIds:['b']};
  const op = commands.archive_task.prepare(s,args);
  expect(op.entityIds).toEqual(['a','b','d','c','e']);
  expect(()=>applyArchive(s,{...op,entityIds:['a','b']},op.payload)).toThrow('REFERENCE');
  expect(()=>commands.archive_task.prepare(s,{...args,additionalIds:['a']})).toThrow('INVALID_PARAMS');
  const moved = apply(s,op,op.payload);
  expect(moved.task.ids).toEqual([]);
  expect(moved.tag.entities.x.taskIds).toEqual([]);
  expect(moved.archiveYoung!.task.ids).toEqual(['a','b','c','d','e','z']);
});

function family() {
  const s = fixture();
  const tasks = s.task.entities;
  tasks.a = {
    ...tasks.a,
    subTaskIds: ['d', 'c', 'e'],
    tagIds: ['x'],
    doneOn: 10,
    notes: 'Parent notes',
    priority: 2,
    timeEstimate: 30,
    timeSpent: 15,
    timeSpentOnDay: { '2026-01-01': 8, '2026-01-02': 7 },
    _hideSubTasksMode: 2,
  };
  tasks.b.tagIds = ['x'];
  s.task.ids.push('c', 'd', 'e');
  tasks.d = { ...task, id: 'd', parentId: 'a', title: 'Done', tagIds: ['x'], timeEstimate: 10 };
  tasks.c = {
    ...task,
    id: 'c',
    parentId: 'a',
    title: 'Open',
    isDone: false,
    tagIds: ['y', 'x'],
    timeSpent: 7,
    timeSpentOnDay: { '2026-01-01': 5, '2026-01-02': 2 },
    notes: 'Child notes',
    timeEstimate: 20,
    priority: 'high',
  };
  tasks.e = {
    ...task,
    id: 'e',
    parentId: 'a',
    title: 'No stamp',
    tagIds: ['y'],
    timeSpent: 5,
    timeSpentOnDay: { '2026-01-02': 5 },
  };
  delete tasks.c.doneOn;
  delete tasks.e.doneOn;
  s.tag.ids.push('x', 'y');
  s.tag.entities.x = { id: 'x', title: 'Shared', taskIds: ['c', 'b', 'a', 'd'] };
  s.tag.entities.y = { id: 'y', title: 'Children', taskIds: ['e', 'c'] };
  s.archiveYoung!.lastTimeTrackingFlush = 1;
  s.archiveYoung!.timeTracking = { project: { p: { '2025-12-01': { s: 7 } } }, tag: {} };
  return s;
}

function transfer(s: State, restore = false) {
  const op = makeArchive(s, 'a', restore);
  return apply(s, op, JSON.parse(JSON.stringify(op.payload)));
}

function totals(state: State) {
  const cursor = { state, seq: 1, receivedAt: 1, clock: {}, seen: new Set<string>() };
  const range = { from: '2026-01-01', to: '2026-01-02' };
  return [
    queries.get_project_stats.execute(cursor, { ...range, id: 'p' }),
    queries.get_tag_stats.execute(cursor, { ...range, id: 'y' }),
  ];
}

const timestamp = Date.parse('2026-03-04T12:00:00Z');

test('archive moves historical days for all contexts, including unrelated projects and tags', () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(timestamp);
  const s = family();
  s.project.ids.push('q');
  s.project.entities.q = { id: 'q', title: 'Other', taskIds: [], backlogTaskIds: [] };
  s.tag.ids.push('other');
  s.tag.entities.other = { id: 'other', title: 'Other', taskIds: [] };
  s.archiveOld!.timeTracking = { project: {}, tag: { other: { '2025-11-01': { e: 4 } } } };
  s.timeTracking = {
    project: { p: { '2026-01-01': { s: 7 }, '2026-01-02': { b: 0 } } },
    tag: { other: { '2026-02-28': { bt: 42 } }, x: {} },
  };
  const date = '2026-03-02';
  const edit = commands.update_work_session.prepare(s, {
    expectedSeq: 1,
    contextType: 'PROJECT',
    id: 'q',
    date,
    startAt: 10,
    endAt: 40,
    breakCount: 1,
    breakMs: 5,
  });
  const base = apply(s, edit, edit.payload);
  const before = structuredClone(base);
  const sessionDays = [
    {contextType:'PROJECT',id:'p',date:'2026-01-01'},
    {contextType:'PROJECT',id:'p',date:'2026-01-02'},
    {contextType:'PROJECT',id:'q',date},
    {contextType:'TAG',id:'other',date:'2026-02-28'},
  ];
  const args = { expectedSeq: 2, id: 'a' };
  expect(() => commands.archive_task.prepare(base,args)).toThrow('CONFLICT');
  expect(() => commands.archive_task.prepare(base,{...args,sessionDays:sessionDays.slice(1)})).toThrow('CONFLICT');
  const op = commands.archive_task.prepare(base, { ...args, sessionDays });
  expect(op.payload).toStrictEqual(makeArchive(family(), 'a', false).payload);
  const moved = apply(base, op, op.payload);
  expect(base).toStrictEqual(before);
  expect(moved.timeTracking).toStrictEqual({
    project: { p: {}, q: {} },
    tag: { other: {}, x: {} },
  });
  expect(moved.archiveYoung!.timeTracking).toStrictEqual({
    project: {
      p: { '2025-12-01': { s: 7 }, '2026-01-01': { s: 7 }, '2026-01-02': { b: 0 } },
      q: { [date]: { s: 10, e: 40, b: 1, bt: 5 } },
    },
    tag: { other: { '2026-02-28': { bt: 42 } }, x: {} },
  });
  expect(moved.archiveYoung!.lastTimeTrackingFlush).toBe(1);
  expect(moved.archiveOld).toStrictEqual(before.archiveOld);
  expect(totals(moved)).toEqual(totals(base));
  const cursor = { state: moved, seq: 3, receivedAt: 1, clock: {}, seen: new Set<string>() };
  const sessions = queries.get_work_sessions;
  const range = sessions.parse({ contextType: 'PROJECT', id: 'q', from: date, to: date });
  expect(sessions.execute(cursor, range)).toMatchObject({
    total: 1,
    items: [{ date, tier: 'young', startAt: 10, endAt: 40, breakCount: 1, breakMs: 5 }],
  });
  now.mockReturnValue(Date.parse('2030-01-01T00:00:00Z'));
  const cold = snapshot.parse(JSON.parse(JSON.stringify(before)));
  const replay = apply(
    cold,
    { ...op, timestamp: timestamp + 1 },
    JSON.parse(JSON.stringify(op.payload)),
  );
  expect(replay).toStrictEqual(moved);
  const restored = transfer(moved, true);
  expect(restored.timeTracking).toStrictEqual(moved.timeTracking);
  expect(restored.archiveYoung!.timeTracking).toStrictEqual(moved.archiveYoung!.timeTracking);
});

test('empty context maps are created in young without needing a clock or clearing prior days', () => {
  const s = family();
  s.timeTracking = { project: { p: {} }, tag: { y: {} } };
  const moved = transfer(s);
  expect(moved.timeTracking).toStrictEqual(s.timeTracking);
  expect(moved.archiveYoung!.timeTracking).toStrictEqual({
    project: { p: { '2025-12-01': { s: 7 } } },
    tag: { y: {} },
  });
});

test('one ambiguous day blocks the whole move, even on a later cold replay', () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(timestamp);
  const op = makeArchive(fixture(), 'a', false);
  const s = fixture();
  s.globalConfig = { misc: { startOfNextDayTime: '23:59' } };
  s.tag.ids.push('TODAY');
  s.tag.entities.TODAY = { id: 'TODAY', title: 'Today', taskIds: [] };
  for (const date of ['2026-03-03', '2026-03-04', '2027-01-01']) {
    s.timeTracking = {
      project: { p: { '2025-01-01': { s: 5 } } },
      tag: { TODAY: { [date]: { b: 1 } } },
    };
    const before = structuredClone(s);
    now.mockReturnValue(timestamp);
    expect(() => makeArchive(s, 'a', false)).toThrow('UNSUPPORTED');
    now.mockReturnValue(Date.parse('2030-01-01T00:00:00Z'));
    expect(() => apply(s, { ...op, timestamp }, op.payload)).toThrow('UNSUPPORTED');
    expect(s).toStrictEqual(before);
  }
  s.timeTracking = { project: { p: { '2026-03-02': { s: 5 } } }, tag: {} };
  for (const clock of [undefined, 0, timestamp - 1, timestamp + 0.5, Number.MAX_SAFE_INTEGER])
    expect(() => apply(s, { ...op, timestamp: clock }, op.payload)).toThrow('UNSUPPORTED');
  const actionPayload = { ...op.payload.actionPayload, today: '2026-03-04' };
  expect(() => apply(s, { ...op, timestamp }, { actionPayload, entityChanges: [] })).toThrow(
    'DELTA',
  );
});

test('archive refuses malformed sessions and conflicting young entries without overwriting them', () => {
  vi.spyOn(Date, 'now').mockReturnValue(timestamp);
  const s = family();
  const op = { ...makeArchive(s, 'a', false), timestamp };
  for (const invalid of [
    undefined,
    { project: {} },
    { project: {}, tag: { constructor: {} } },
    { project: { ['__proto__']: {} }, tag: {} },
    { project: { p: { '2026-02-29': { s: 1 } } }, tag: {} },
    { project: {}, tag: { x: { '2026-01-01': { extra: 1 } } } },
  ]) {
    expect(() => makeArchive({ ...s, timeTracking: invalid }, 'a', false)).toThrow('UNSUPPORTED');
    const archiveYoung = { ...s.archiveYoung!, timeTracking: invalid };
    expect(() => apply({ ...s, archiveYoung }, op, op.payload)).toThrow('UNSUPPORTED');
  }
  s.timeTracking = { project: { p: { '2025-12-01': { e: 8 } } }, tag: {} };
  const before = structuredClone(s);
  expect(() => makeArchive(s, 'a', false)).toThrow('CONFLICT');
  expect(() => apply(s, op, op.payload)).toThrow('CONFLICT');
  expect(s).toStrictEqual(before);
  s.timeTracking = structuredClone(s.archiveYoung!.timeTracking);
  expect(transfer(s).archiveYoung!.timeTracking).toStrictEqual(s.timeTracking);
});

test('real task and time reducers feed archive/restore without a synthetic parent balance', () => {
  let state = fixture();
  const run = (change: Change) => {
    state = apply(state, change, JSON.parse(JSON.stringify(change.payload)));
    return change.entityId;
  };
  const expectedSeq = 1;
  const parentId = run(
    commands.create_task.prepare(state, { expectedSeq, title: 'Root', projectId: 'p' }),
  );
  const ids = [];
  for (const duration of [1000, 2000]) {
    const id = run(
      commands.create_subtask.prepare(state, { expectedSeq, parentId, title: 'Child' }),
    );
    ids.push(id);
    run(commands.add_time_spent.prepare(state, { expectedSeq, id, duration, date: '2026-01-01' }));
    run(commands.complete_task.prepare(state, { expectedSeq, id }));
  }
  const target = { expectedSeq, id: parentId };
  run(commands.complete_task.prepare(state, target));
  run(commands.archive_task.prepare(state, target));
  expect(state.archiveYoung!.task.entities[parentId].timeSpent).toBe(3000);
  run(commands.restore_task.prepare(state, target));
  expect(state.task.entities[parentId]).toMatchObject({
    isDone: false,
    subTaskIds: ids,
    timeSpentOnDay: { '2026-01-01': 3000 },
  });
  expect(ids.map((id) => state.task.entities[id].timeSpent)).toEqual([1000, 2000]);
});

test('a cleared child schedule produces identical archive snapshots before and after JSON replay', () => {
  const s = family();
  s.tag.ids.push('TODAY');
  s.tag.entities.TODAY = { id: 'TODAY', title: 'Today', taskIds: [] };
  const target = { expectedSeq: 1, id: 'c' };
  const schedule = commands.schedule_task.prepare(s, {
    ...target,
    dueWithTime: Date.now() + 10 * 86_400_000,
  });
  const scheduled = apply(s, schedule, schedule.payload);
  expect(() => makeArchive(scheduled, 'a', false)).toThrow('UNSUPPORTED');
  const clear = commands.unschedule_task.prepare(scheduled, target);
  const cleared = apply(scheduled, clear, clear.payload);
  const op = makeArchive(cleared, 'a', false);
  expect(op).toStrictEqual(makeArchive(JSON.parse(JSON.stringify(cleared)), 'a', false));
  const moved = apply(cleared, op, op.payload);
  expect(moved.archiveYoung).toStrictEqual(transfer(cleared).archiveYoung);
  expect(moved.archiveYoung!.task.entities.c).not.toHaveProperty('dueWithTime');
});

test('one archive operation moves the exact tree; restore uses entity snapshots in child order', () => {
  const s = family();
  const { a, c, d, e } = s.task.entities;
  const op = makeArchive(s, 'a', false);
  expect(op).toStrictEqual({
    actionType: '[Task Shared] moveToArchive',
    entityType: 'TASK',
    opType: 'UPD',
    entityId: 'a',
    entityIds: ['a', 'd', 'c', 'e'],
    payload: { actionPayload: { tasks: [{ ...a, subTasks: [d, c, e] }] }, entityChanges: [] },
  });
  const moved = apply(s, op, op.payload);
  expect(s).toStrictEqual(family());
  expect(moved.task.ids).toEqual(['b']);
  expect(moved.project.entities.p.taskIds).toEqual(['b']);
  expect(moved.tag.entities.x.taskIds).toEqual(['b']);
  expect(moved.tag.entities.y.taskIds).toEqual([]);
  expect(moved.archiveYoung!.lastTimeTrackingFlush).toBe(1);
  expect(moved.archiveYoung!.timeTracking).toEqual(s.archiveYoung!.timeTracking);
  const archived = moved.archiveYoung!.task;
  expect(archived.ids).toEqual(['a', 'c', 'd', 'e', 'z']);
  const { _hideSubTasksMode: _mode, ...root } = a;
  expect(archived.entities.a).toEqual({ ...root, subTasks: [d, c, e] });
  expect(archived.entities.a).not.toHaveProperty('_hideSubTasksMode');
  expect(archived.entities.c).toEqual({ ...c, subTasks: [] });
  expect(archived.entities.c).not.toHaveProperty('doneOn');
  expect(archived.entities.d).toEqual({ ...d, subTasks: [] });
  expect(archived.entities.e).toEqual({ ...e, doneOn: 10, subTasks: [] });
  expect(totals(moved)).toEqual([
    { ms: 21, entries: 6 },
    { ms: 12, entries: 3 },
  ]);
  expect(totals(moved)).toEqual(totals(s));
  const flushed = apply(
    moved,
    {
      actionType: '[Archive] Flush Young to Old',
      entityType: 'ALL',
      opType: 'BATCH',
    },
    { actionPayload: { timestamp: 22 * 86_400_000 }, entityChanges: [] },
  );
  for (const base of [moved, flushed]) {
    const undo = makeArchive(base, 'a', true);
    expect(undo.entityId).toBe('a');
    expect(undo.entityIds).toBeUndefined();
    expect(undo.payload).toStrictEqual({
      actionPayload: {
        task: archived.entities.a,
        subTasks: ['d', 'c', 'e'].map((k) => archived.entities[k]),
      },
      entityChanges: [],
    });
    const restored = apply(base, { ...undo, entityIds: ['a'] }, undo.payload);
    expect(restored.task.ids).toEqual(['b', 'a', 'd', 'c', 'e']);
    expect(restored.task.entities.a).not.toHaveProperty('doneOn');
    expect(restored.task.entities.a).toMatchObject({
      isDone: false,
      subTaskIds: ['d', 'c', 'e'],
      timeSpent: 15,
    });
    for (const id of ['d', 'c', 'e'])
      expect(restored.task.entities[id]).toStrictEqual(archived.entities[id]);
    expect(restored.project.entities.p.taskIds).toEqual(['b', 'a']);
    expect(restored.project.entities.p.backlogTaskIds).toEqual([]);
    expect(restored.tag.entities.x.taskIds).toEqual(['b', 'a', 'd', 'c']);
    expect(restored.tag.entities.y.taskIds).toEqual(['c', 'e']);
    expect([...restored.archiveYoung!.task.ids, ...restored.archiveOld!.task.ids]).toEqual(['z']);
    expect(totals(restored)).toEqual(totals(s));
    expect(() => apply(restored, undo, undo.payload)).toThrow('NOT_FOUND');
  }
});

test('a backlog root returns to the regular list; the Web restore action plans only the root for Today', () => {
  const s = family();
  s.project.entities.p.taskIds = ['b'];
  s.project.entities.p.backlogTaskIds = ['a'];
  s.tag.ids.push('TODAY');
  s.tag.entities.TODAY = { id: 'TODAY', title: 'Today', taskIds: ['b'] };
  const base = transfer(s);
  expect(base.project.entities.p.backlogTaskIds).toEqual([]);
  const op = makeArchive(base, 'a', true);
  const today = '2026-02-01';
  const payload = JSON.parse(JSON.stringify(op.payload));
  payload.actionPayload.restoreToToday = { today, startOfNextDayDiffMs: 3600000 };
  expect(() => apply(base, op, payload)).toThrow('DELTA');
  payload.actionPayload.task.dueDay = today;
  const restored = apply(base, op, payload);
  expect(restored.project.entities.p.taskIds).toEqual(['b', 'a']);
  expect(restored.tag.entities.TODAY.taskIds).toEqual(['a', 'b']);
  expect(restored.task.entities.a.dueDay).toBe(today);
  expect(restored.task.entities.d.dueDay).toBeUndefined();
  expect(restored.planner).toEqual(s.planner);
  expect(base.tag.entities.TODAY.taskIds).toEqual(['b']);
});

test('a different reducer-local modified stamp is allowed but every business field and ID must match', () => {
  const s = family();
  const op = makeArchive(s, 'a', false);
  const payload = JSON.parse(JSON.stringify(op.payload));
  const root = payload.actionPayload.tasks[0];
  root.modified = 20;
  root.subTasks[0].modified = 21;
  const moved = apply(s, op, payload);
  expect(moved.archiveYoung!.task.entities.a.modified).toBe(20);
  expect(moved.archiveYoung!.task.entities.d.modified).toBe(21);
  for (const entityIds of [undefined, ['a'], ['a', 'c', 'd', 'e'], ['a', 'd', 'd', 'e']])
    expect(() => apply(s, { ...op, entityIds }, payload)).toThrow('REFERENCE');
  root.subTasks[0].modified = -1;
  expect(() => apply(s, op, payload)).toThrow('DELTA');
  root.subTasks[0].modified = 21;
  root.subTasks[0].title = 'stale';
  expect(() => apply(s, op, payload)).toThrow('DELTA');
  expect(s).toStrictEqual(family());
  const restore = makeArchive(moved, 'a', true);
  const restorePayload = JSON.parse(JSON.stringify(restore.payload));
  expect(() => apply(moved, { ...restore, entityIds: op.entityIds }, restorePayload)).toThrow(
    'REFERENCE',
  );
  restorePayload.actionPayload.subTasks.pop();
  expect(() => apply(moved, restore, restorePayload)).toThrow('DELTA');
  const forged = JSON.parse(JSON.stringify(restore.payload));
  forged.actionPayload.task.subTasks[0].tagIds = [];
  expect(() => apply(moved, restore, forged)).toThrow('DELTA');
  expect(moved.archiveYoung!.task.ids).toEqual(['a', 'c', 'd', 'e', 'z']);
});

test('a child cannot be moved alone, silently dropped, taken from another tier, or detached from a live link', () => {
  for (const restore of [false, true]) {
    const base = restore ? transfer(family()) : family();
    expect(() => makeArchive(base, 'd', restore)).toThrow();
    for (const change of [
      { title: ' SP-TEST-marker' },
      { projectId: 'else' },
      { parentId: 'b' },
      { subTaskIds: ['e'] },
      { issueId: 'i' },
      { repeatCfgId: 'r' },
      { dueDay: '2026-01-01' },
      { timeSpent: 99 },
      { tagIds: ['absent'] },
    ]) {
      const state = structuredClone(base);
      Object.assign((restore ? state.archiveYoung!.task : state.task).entities.c, change);
      expect(() => makeArchive(state, 'a', restore)).toThrow();
    }
    for (const fields of [
      { planner: { days: { '2026-01-01': ['e'] } } },
      { section: { ids: ['x'], entities: { x: { taskIds: ['d'] } } } },
      { task: { ...base.task, currentTaskId: 'c' } },
    ])
      expect(() => makeArchive({ ...base, ...fields }, 'a', restore)).toThrow();
    base.archiveOld!.task = { ids: ['f'], entities: { f: { ...task, id: 'f', parentId: 'a' } } };
    expect(() => makeArchive(base, 'a', restore)).toThrow('HIERARCHY');
  }
  const split = transfer(family());
  const young = split.archiveYoung!.task;
  split.archiveOld!.task = { ids: ['c'], entities: { c: young.entities.c } };
  delete young.entities.c;
  young.ids = young.ids.filter((k) => k !== 'c');
  expect(() => makeArchive(split, 'a', true)).toThrow();
});

const compress = { actionType: '[Archive] Compress Archive', entityType: 'ALL', opType: 'BATCH' };
const cutoff = { timestamp: 365 * 86_400_000 + 10, oneYearAgoTimestamp: 10 };
const compression = { actionPayload: cutoff, entityChanges: [] };

test('SP compression removes all child entities once, retaining parent time, nested cache and both archive clocks', () => {
  const s = transfer(family());
  const old = s.archiveOld!;
  old.lastTimeTrackingFlush = 6;
  old.task = {
    ids: ['old', 'legacy', 'child'],
    entities: {
      old: {
        ...task,
        id: 'old',
        notes: 'Old notes',
        subTaskIds: ['child'],
        issueType: 'GITHUB',
        issueId: 'i',
        issueProviderId: 'q',
        issueWasUpdated: false,
        issueTimeTracked: { '2026-01-01': 3 },
        issueLastUpdated: null,
        issueAttachmentNr: 0,
        issuePoints: 1,
        issueLastSyncedValues: { title: 'Keep' },
      },
      legacy: { ...task, id: 'legacy', notes: 'Legacy', issuePoints: 0 },
      child: { ...task, id: 'child', parentId: 'old' },
    },
  };
  delete old.task.entities.legacy.doneOn;
  const before = structuredClone(s);
  const result = apply(s, compress, compression);
  expect(result.task).toEqual(s.task);
  expect(result.archiveYoung!.task.ids).toEqual(['a', 'z']);
  expect(result.archiveYoung!.task.entities.a).toStrictEqual({
    ...before.archiveYoung!.task.entities.a,
    subTaskIds: [],
  });
  expect(result.archiveYoung!.task.entities.a.notes).toBe('Parent notes');
  expect(result.archiveYoung!.task.entities.c).toBeUndefined();
  expect(result.archiveOld!.task.ids).toEqual(['old', 'legacy']);
  expect(result.archiveOld!.task.entities.old).toStrictEqual({
    ...task,
    id: 'old',
    issueType: 'GITHUB',
    issueId: 'i',
    issueLastSyncedValues: { title: 'Keep' },
  });
  expect(result.archiveOld!.task.entities.legacy).not.toHaveProperty('notes');
  expect(result.archiveOld!.task.entities.legacy).not.toHaveProperty('issuePoints');
  expect(result.archiveYoung!.timeTracking).toEqual(s.archiveYoung!.timeTracking);
  expect(result.archiveYoung!.lastTimeTrackingFlush).toBe(1);
  expect(result.archiveOld!.lastTimeTrackingFlush).toBe(6);
  expect(totals(result)[0]).toMatchObject({ ms: 27 });
  expect(totals(s)[0]).toMatchObject({ ms: 27 });
  expect(transfer(result, true).task.ids).toEqual(['b', 'a']);
  expect(apply(result, compress, compression)).toStrictEqual(result);
  expect(s).toStrictEqual(before);
});

test('compression rejects invalid metadata, incomplete trees and per-day undercounts without partial writes', () => {
  const s = transfer(family());
  for (const meta of [
    { entityId: 'a' },
    { entityIds: ['a'] },
    { opType: 'UPD' },
    { entityType: 'TASK' },
  ])
    expect(() => apply(s, { ...compress, ...meta }, compression)).toThrow('REFERENCE');
  for (const bad of [
    { timestamp: 10 },
    { ...cutoff, oneYearAgoTimestamp: 0 },
    { ...cutoff, timestamp: 9 },
    { ...cutoff, extra: true },
  ])
    expect(() => apply(s, compress, { ...compression, actionPayload: bad })).toThrow('DELTA');
  expect(() => apply(s, compress, { ...compression, entityChanges: [{}] })).toThrow('DELTA');
  expect(() => apply({ ...s, archiveOld: undefined }, compress, compression)).toThrow(
    'MISSING_SLICE',
  );
  s.archiveOld!.task = {
    ids: ['orphan'],
    entities: { orphan: { ...task, id: 'orphan', parentId: 'a' } },
  };
  expect(() => apply(s, compress, compression)).toThrow('HIERARCHY');
  expect(s.archiveYoung!.task.ids).toContain('e');
  const badTime = transfer(family());
  badTime.archiveYoung!.task.entities.a.timeSpentOnDay = { '2026-01-01': 7, '2026-01-02': 8 };
  expect(() => apply(badTime, compress, compression)).toThrow('RANGE');
  expect(() => makeArchive(badTime, 'a', true)).toThrow('RANGE');
});

test('archive flush uses the event clock, moves children with parents and preserves the source', () => {
  const s = fixture();
  const young = s.archiveYoung!.task;
  young.entities.z.subTaskIds = ['child'];
  young.entities.child = { ...task, id: 'child', parentId: 'z', doneOn: 1000 };
  young.ids.push('child');
  const op = { actionType: '[Archive] Flush Young to Old', entityType: 'ALL', opType: 'BATCH' };
  const boundary = 21 * 86400000 + 2;
  const run = (timestamp: number) =>
    applyArchive(s, op, { actionPayload: { timestamp }, entityChanges: [] });
  expect(run(boundary).archiveOld!.task.ids).toEqual([]);
  const result = run(boundary + 1);
  expect(result.archiveOld!.task.ids).toEqual(['child', 'z']);
  expect(result.archiveYoung!.task.ids).toEqual([]);
  expect(result.archiveOld!.lastTimeTrackingFlush).toBe(boundary + 1);
  expect(young.ids).toEqual(['z', 'child']);
  expect(() => run(0)).toThrow('DELTA');
  young.entities.child.parentId = 'absent';
  expect(() => run(boundary)).toThrow('HIERARCHY');
});

test('flush replaces overlapping worklog days without dropping older dates or mutating input', () => {
  const s = fixture();
  const young = { project: { p: { '2026-03-01': { s: 7, e: 9 } } }, tag: {} };
  s.archiveYoung!.timeTracking = young;
  s.archiveOld!.timeTracking = {
    project: { p: { '2026-02-28': { s: 1 }, '2026-03-01': { s: 3 } } },
    tag: {},
  };
  const op = { actionType: '[Archive] Flush Young to Old', entityType: 'ALL', opType: 'BATCH' };
  const run = () => applyArchive(s, op, { actionPayload: { timestamp: 100 }, entityChanges: [] });
  const result = run();
  expect(result.archiveYoung!.timeTracking).toEqual(tracking);
  expect(result.archiveOld!.timeTracking).toEqual({
    project: { p: { '2026-02-28': { s: 1 }, '2026-03-01': { s: 7, e: 9 } } },
    tag: {},
  });
  expect(s.archiveYoung!.timeTracking).toEqual(young);
  s.archiveYoung!.timeTracking = { project: { constructor: {} }, tag: {} };
  expect(run).toThrow('UNSUPPORTED');
});

test('move sorts young, restore appends and reopens from either tier', () => {
  const s = fixture();
  const op = makeArchive(s, 'a', false);
  const archived = { ...task, subTasks: [] };
  expect(op.payload).toStrictEqual({
    actionPayload: { tasks: [archived] },
    entityChanges: [],
  });
  const next = applyArchive(s, { ...op, entityIds: ['a'] }, op.payload);
  expect(s).toStrictEqual(fixture());
  expect(next.task.ids).toEqual(['b']);
  expect(next.project.entities.p.taskIds).toEqual(['b']);
  expect(next.archiveYoung?.task.ids).toEqual(['a', 'z']);
  expect(next.archiveYoung?.task.entities.a).toStrictEqual(archived);
  for (const old of [false, true]) {
    const base = old
      ? {
          ...next,
          archiveYoung: next.archiveOld,
          archiveOld: next.archiveYoung,
        }
      : next;
    const restore = makeArchive(base, 'a', true);
    expect(restore.payload).toStrictEqual({
      actionPayload: { task: archived, subTasks: [] },
      entityChanges: [],
    });
    const result = applyArchive(base, restore, restore.payload);
    expect(result.task.ids).toEqual(['b', 'a']);
    expect(result.project.entities.p.taskIds).toEqual(['b', 'a']);
    const { doneOn: _doneOn, ...open } = archived;
    expect(result.task.entities.a).toStrictEqual({ ...open, isDone: false });
    expect(result[old ? 'archiveOld' : 'archiveYoung']?.task.ids).toEqual(['z']);
    expect(result.timeTracking).toEqual(tracking);
    expect(() => applyArchive(result, restore, restore.payload)).toThrow();
  }
});
test('rejects forged envelopes, metadata, stale snapshots and linked state', () => {
  const s = fixture();
  const op = makeArchive(s, 'a', false);
  for (const bad of [
    { entityIds: ['a', 'b'] },
    { entityType: 'TAG' },
    { opType: 'DEL' },
    { actionType: 'other' },
  ])
    expect(() => applyArchive(s, { ...op, ...bad }, op.payload)).toThrow();
  expect(() => applyArchive(s, op, { ...op.payload, entityChanges: [{}] })).toThrow('DELTA');
  s.task.entities.a.title = 'changed';
  expect(() => applyArchive(s, op, op.payload)).toThrow('DELTA');
  for (const fields of [
    { title: 'SP-TEST-marker' },
    { dueDay: '2026-01-02' },
    { isDone: false },
    { timeSpent: 4 },
    { issueId: 'i' },
    { tagIds: ['t'] },
    { subTaskIds: ['b'] },
  ]) {
    const state = fixture();
    Object.assign(state.task.entities.a, fields);
    expect(() => makeArchive(state, 'a', false)).toThrow();
  }
  for (const fields of [
    { timeTracking: { project: { p: { '2026-01-01': {} } }, tag: {} } },
    { planner: { days: { '2026-01-01': ['a'] } } },
    { section: { entities: { x: { taskIds: ['a'] } } } },
  ])
    expect(() => makeArchive({ ...s, ...fields }, 'a', false)).toThrow();
});
