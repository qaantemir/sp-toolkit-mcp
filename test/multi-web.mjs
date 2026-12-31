import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { openReader } from '../scripts/mcp.mjs';
import { backfill } from '../scripts/cloud-browser.mjs';

const date = '2026-07-13';
const projectId = 'INBOX_PROJECT';

function match(actual, expected, label) {
  // Assertion diffs must never dump the journal or the browser store.
  if (!isDeepStrictEqual(actual, expected)) throw Error(`MULTI_${label}`);
}

function normalized(cursor) {
  const copy = structuredClone(cursor);
  // SP's task-shared-crud reducer stamps modified with Date.now() during replay.
  for (const task of Object.values(copy.state.task.entities))
    if (Number.isSafeInteger(task.modified)) task.modified = 0;
  return copy;
}

async function device(web, cursor, fresh = false) {
  const { id, clock } = await web.page.evaluate(async () => {
    const read = (request) =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(Error());
      });
    const db = await read(indexedDB.open('SUP_OPS'));
    try {
      const tx = db.transaction(['client_id', 'vector_clock']);
      const [id, entry] = await Promise.all(
        ['client_id', 'vector_clock'].map((name) => read(tx.objectStore(name).get('current'))),
      );
      return { id, clock: entry.clock };
    } finally {
      db.close();
    }
  });
  if (!id) throw Error('MULTI_DEVICE');
  // Full-state import preserves a new device's own local counter before its first upload.
  if (fresh && Object.hasOwn(cursor.clock, id)) throw Error('MULTI_FRESH_ID');
  match(clock, fresh ? { ...cursor.clock, [id]: 1 } : cursor.clock, 'CLOCK_' + web.clientName);
  return id;
}

async function tail(config, base, count) {
  const res = await fetch(`${config.baseUrl}/api/sync/ops?sinceSeq=${base.seq}&limit=10`, {
    headers: { Authorization: `Bearer ${config.accessToken}` },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw Error('LAB_HTTP');
  const { ops, latestSeq, hasMore } = await res.json();
  match([ops.length, latestSeq, hasMore], [count, base.seq + count, false], 'JOURNAL');
  return ops.map(({ op }) => op);
}

async function checkRace(config, base, merged, child, writers) {
  const ops = await tail(config, base, 5);
  match(merged.seq, base.seq + ops.length, 'MERGED_SEQ');
  const clock = { ...base.clock };
  for (const [author, target] of writers) {
    const own = ops.filter((op) => op.clientId === author);
    match(own.length, target ? 2 : 1, 'COUNT');
    // Every author must start from the same clock, without observing the other branches.
    const branch = { ...base.clock, [author]: base.clock[author] ?? 1 };
    for (const [i, op] of own.entries()) {
      match(op.entityId, i ? target : child, 'TARGET');
      match(op.actionType, i ? '[Task Shared] updateTask' : '[TimeTracking] Sync time spent', 'OP');
      match(op.isPayloadEncrypted && merged.seen.has(op.id), true, 'RECEIPT');
      branch[author]++;
      match(op.vectorClock, branch, 'CONCURRENCY');
    }
    clock[author] = branch[author];
  }
  match(merged.clock, clock, 'MERGED_CLOCK');
}

export async function multiWeb({
  browser,
  sp,
  app: a,
  run,
  config,
  blockBackgroundSync,
  pull,
  result,
  compare,
  report,
}) {
  const { baseUrl, accessToken, password } = config;
  if (baseUrl !== 'http://127.0.0.1:19876') throw Error('MULTI_ORIGIN');
  const initial = result.state.task;
  const parent = initial.ids.find((id) => initial.entities[id].title === `A-${run}-Synthetic`);
  const child = initial.ids.find((id) => initial.entities[id].title === `${run}-Child`);
  if (!parent || !child || initial.ids.length !== 2) throw Error('MULTI_SEED');
  match(initial.entities[parent].subTaskIds, [child], 'TREE');
  match(initial.entities[child].parentId, parent, 'PARENT');

  const join = async (label) => {
    const web = await sp.createSimulatedClient(browser, 'http://localhost:4242', label, run);
    await web.sync.setupSuperSync(config);
    await web.sync.syncAndWait();
    return web;
  };
  const writer = randomUUID();
  let mcp = await openReader(baseUrl, accessToken, password, undefined, writer);
  let seq = result.seq;
  const call = async (name, args = {}, write = false) => {
    const r = await mcp.callTool({ name, arguments: write ? { ...args, expectedSeq: seq } : args });
    if (r.isError || !r.structuredContent) throw Error(`MULTI_${name.toUpperCase()}`);
    const { data } = r.structuredContent;
    if (write) {
      if (data.status !== 'confirmed' || !data.id || !data.operationId) throw Error('LAB_ACK');
      seq++;
    }
    match(r.structuredContent.seq, seq, 'SEQ');
    return data;
  };
  try {
    const title = `${run}-MCP`;
    const { id: leaf } = await call('create_task', { title, projectId, notes: run }, true);
    const { id: tagId } = await call('create_tag', { title: `${run}-Tag` }, true);
    await call('add_tag_to_task', { id: leaf, tagId }, true);
    await a.sync.syncAndWait();
    const b = await join('B');
    const base = await pull(result);
    match(base.seq, seq, 'BASE');
    match(base.state.task.entities[leaf].tagIds, [tagId], 'BASE_TASK_TAGS');
    match(base.state.tag.entities[tagId].taskIds, [leaf], 'BASE_TAG_TASKS');
    for (const web of [a, b]) {
      await web.page.evaluate(blockBackgroundSync);
      await web.page.addInitScript(blockBackgroundSync);
      await compare(base, web, mcp);
    }
    const [idA, idB] = await Promise.all([device(a, base), device(b, base, true)]);
    match(new Set([idA, idB, writer]).size, 3, 'IDENTITY');
    report('MULTI_BASE_MATCH', seq);

    await a.workView.gotoInbox();
    const renamed = `${run}-FromA`;
    const renamedParent = `${run}-FromB`;
    await Promise.all([
      backfill(a.page, {taskId:child, date, duration:3000}),
      backfill(b.page, {taskId:child, date, duration:5000}),
    ]);
    await sp.renameTask(a, title, renamed);
    await sp.renameTask(b, initial.entities[parent].title, renamedParent);
    await sp.expectExactTaskTime(a, `${run}-Child`, 3000);
    await sp.expectExactTaskTime(b, `${run}-Child`, 5000);
    await call('add_time_spent', { id: child, date, duration: 11000 }, true);
    for (const web of [a, b, a, b]) await web.sync.syncAndWait();
    const merged = await pull(base);
    await checkRace(config, base, merged, child, [[idA, leaf], [idB, parent], [writer]]);
    match(merged.state.timeTracking, base.state.timeTracking, 'BACKFILL_SESSIONS');
    for (const key of ['task', 'tag', 'project'])
      match(merged.state[key].ids, base.state[key].ids, 'IDS');
    seq = merged.seq;
    report('MULTI_CONCURRENT_CLOCKS', seq);

    async function checkMcp(notes) {
      match((await call('validate_state')).valid, true, 'VALIDATE');
      match((await call('sync_status')).pending, [], 'PENDING');
      const root = await call('get_task', { id: parent });
      const sub = await call('get_task', { id: child });
      const task = await call('get_task', { id: leaf });
      match([root.id, sub.id, task.id], [parent, child, leaf], 'TASK_ID');
      for (const t of [root, sub, task]) match(t.projectId, projectId, 'PROJECT');
      match(sub.title, initial.entities[child].title, 'CHILD');
      match([root.title, root.subTaskIds, sub.parentId], [renamedParent, [child], parent], 'TREE');
      match([task.title, task.notes, task.tagIds], [renamed, notes, [tagId]], 'TAG');
      match([root.timeSpent, sub.timeSpent], [19000, 19000], 'TOTAL');
      const work = await call('get_worklog', { from: date, to: date });
      match(work.items, [{ taskId: child, date, ms: 19000 }], 'WORKLOG');
      for (const [query, id, expected] of [
        ['get_project_tasks', projectId, [leaf, parent]],
        ['get_project_backlog', projectId, []],
        ['get_tasks_by_tag', tagId, [leaf]],
      ]) {
        const { items, total } = await call(query, { id });
        match(total, expected.length, 'SIZE');
        const ids = items.map((t) => t.id);
        match(ids, expected, 'ORDER');
      }
    }
    const checkWeb = async (web, cursor, expectedId) => {
      await compare(cursor, web, mcp);
      const id = await device(web, cursor, !expectedId);
      if (expectedId) match(id, expectedId, 'RESTART_ID');
    };
    const peers = [
      [a, idA],
      [b, idB],
    ];
    await checkMcp(run);
    for (const [web, id] of peers) await checkWeb(web, merged, id);
    report('MULTI_MERGED_MATCH', seq);

    // stdio doesn't expose its clock. Its next real write must include both Web branches.
    const notes = `${run}-After`;
    const receipt = await call('update_task', { id: leaf, notes }, true);
    const [op] = await tail(config, merged, 1);
    match([op.id, op.clientId, op.entityId], [receipt.operationId, writer, leaf], 'MCP_RECEIPT');
    match(op.vectorClock, { ...merged.clock, [writer]: merged.clock[writer] + 1 }, 'MCP_CLOCK');
    const final = await pull(merged);
    match(final.seq, seq, 'FINAL_SEQ');
    match(final.state.task.entities[leaf].notes, notes, 'FINAL_NOTES');
    match(final.clock, op.vectorClock, 'FINAL_CLOCK');
    for (const [web, id] of peers) {
      await web.sync.syncAndWait();
      await checkWeb(web, final, id);
      await web.page.reload();
      await web.workView.waitForTaskList();
      await checkWeb(web, final, id);
      await sp.closeClient(web);
    }
    await mcp.close();
    mcp = await openReader(baseUrl, accessToken, password, undefined, writer);
    await checkMcp(notes);
    match(normalized(await pull()), normalized(final), 'COLD_REPLAY');
    report('MULTI_RESTART_MATCH', seq);
    const c = await join('C');
    await checkWeb(c, final);
    await sp.closeClient(c);
    match(await pull(final), final, 'STABLE');
    report('MULTI_FRESH_WEB_MATCH', seq);
  } finally {
    await mcp.close();
  }
}
