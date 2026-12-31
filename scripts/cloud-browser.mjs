import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve, sep } from 'node:path';
import { build } from 'esbuild';
import { gunzipSync } from 'node:zlib';
import { isDeepStrictEqual } from 'node:util';
import { callOwned, openReader } from './mcp.mjs';
import { DEFAULT_TASK_REPEAT_CFG } from '../vendor/reducers.js';

const local = 'http://127.0.0.1:19876';
const cloud = 'https://sync.super-productivity.com';
const web = 'http://localhost:4242';
const sha = '6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8';

// SP's manual backfill skips local timer/session stamps and auto-planning for Today.
export function backfill(page, change) {
  return page.evaluate(({taskId,date,duration}) => {
    const store = window.__e2eTestHelpers.store;
    let task;
    store.subscribe(s => task = s.tasks.entities[taskId]).unsubscribe();
    if (task?.id !== taskId) throw Error('LAB_SCOPE');
    store.dispatch({type:'[TimeTracking] Add time spent',task,date,duration,
      isFromTrackingReminder:false,isBackfill:true});
    store.dispatch({type:'[TimeTracking] Sync time spent',taskId,date,duration,
      meta:{entityType:'TASK',entityId:taskId,opType:'UPD',isPersistent:true}});
  }, change);
}

async function run(root, { url, token, password, marker, markerId, target, observe }) {
  let browser;
  let stage = 'checkout';
  try {
    root = resolve(root);
    if (
      execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: root,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
        .toString()
        .trim() !== sha ||
      process.env.DEBUG ||
      process.env.PWDEBUG ||
      process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0'
    )
      throw Error();
    const dist = realpathSync(join(root, '.tmp/angular-dist/browser'));
    const require = createRequire(join(root, 'package.json'));
    const { chromium } = require('@playwright/test');
    const { decrypt } = require('@sp/sync-core');
    const bundle = await build({
      entryPoints: [join(root, 'e2e/utils/supersync-helpers.ts')],
      platform: 'node',
      format: 'cjs',
      bundle: true,
      external: ['@playwright/test'],
      write: false,
      drop: ['console'],
      logLevel: 'silent',
    });
    const helpers = {};
    new Function('module', 'require', '__dirname', bundle.outputFiles[0].text)(
      helpers,
      require,
      join(root, '.tmp', 'oracle'),
    );
    stage = 'launch';
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    });
    let downloads = 0, downloadedSeq;
    let editor,
      allowed,
      posted = false;
    async function open() {
      const fake = randomUUID();
      const client = await helpers.exports.createSimulatedClient(
        {
          newContext: async (options) => {
            const ctx = await browser.newContext({
              ...options,
              serviceWorkers: 'block',
            });
            await ctx.routeWebSocket('**/*', (socket) => socket.close());
            await ctx.route('**/*', async (route) => {
              const req = route.request();
              const { origin, pathname, search } = new URL(req.url());
              try {
                if (origin === web && req.method() === 'GET') {
                  const path = realpathSync(
                    join(dist, pathname === '/' ? 'index.html' : decodeURIComponent(pathname)),
                  );
                  if (path.startsWith(dist + sep)) return await route.fulfill({ path });
                }
                if (
                  origin === url &&
                  pathname === '/api/sync/ops' &&
                  (['GET', 'OPTIONS'].includes(req.method()) ||
                    (allowed && req.method() === 'POST'))
                ) {
                  const headers = {
                    'access-control-allow-origin': web,
                    'access-control-allow-headers':
                      'authorization,content-type,content-encoding,x-client-id',
                    'access-control-allow-methods': 'GET, POST',
                  };
                  if (req.method() === 'OPTIONS')
                    return await route.fulfill({ status: 204, headers });
                  if (req.method() === 'POST') {
                    if (posted || !allowed) throw Error();
                    stage = 'parse-upload';
                    const buf = req.postDataBuffer();
                    const body = JSON.parse((buf[0] === 31 ? gunzipSync(buf) : buf).toString());
                    const op = body.ops[0];
                    if (body.ops.length !== 1) {
                      stage = 'batch';
                      throw Error();
                    }
                    if (body.clientId !== op.clientId || op.schemaVersion !== 4) {
                      stage = 'sender';
                      throw Error();
                    }
                    if (
                      op.entityType !== 'TASK' ||
                      op.opType !== 'UPD' ||
                      op.actionType !== allowed.actionType
                    ) {
                      stage = 'action';
                      throw Error();
                    }
                    if (
                      op.entityId !== allowed.id ||
                      (op.entityIds !== undefined && !isDeepStrictEqual(op.entityIds,[allowed.id])) ||
                      op.isPayloadEncrypted !== true
                    ) {
                      stage = 'entity';
                      throw Error();
                    }
                    if (body.lastKnownServerSeq !== allowed.seq) {
                      stage = 'seq';
                      throw Error();
                    }
                    stage = 'verify-payload';
                    const payload = JSON.parse(await decrypt(op.payload, password));
                    if (!isDeepStrictEqual(payload,allowed.payload)) throw Error();
                    const auth = { Authorization: `Bearer ${token}` };
                    const latest = await fetch(url + pathname + '?sinceSeq=' + allowed.seq, {
                      redirect: 'error',
                      headers: auth,
                      signal: AbortSignal.timeout(15000),
                    });
                    if (!latest.ok || (await latest.json()).latestSeq !== allowed.seq)
                      throw Error();
                    posted = true;
                    stage = 'post';
                    const response = await fetch(url + pathname, {
                      method: 'POST',
                      redirect: 'error',
                      headers: { ...auth, 'content-type': 'application/json' },
                      body: JSON.stringify(body),
                      signal: AbortSignal.timeout(15000),
                    });
                    const ack = await response.json();
                    if (
                      !response.ok ||
                      ack.results.length !== 1 || ack.results[0]?.opId !== op.id ||
                      !ack.results[0]?.accepted ||
                      ack.results[0]?.serverSeq !== allowed.seq + 1
                    )
                      throw Error();
                    stage = 'ack';
                    return await route.fulfill({ headers, json: ack });
                  }
                  const res = await fetch(url + pathname + search, {
                    redirect: 'error',
                    headers: { Authorization: `Bearer ${token}` },
                    signal: AbortSignal.timeout(15000),
                  });
                  if (!res.ok) throw Error();
                  const journal = await res.json();
                  if (!journal.hasMore) downloadedSeq = journal.latestSeq;
                  downloads++;
                  return await route.fulfill({
                    headers,
                    json: journal,
                  });
                }
              } catch {}
              await route.abort().catch(() => {});
            });
            return ctx;
          },
        },
        web,
        'B',
        '',
        {
          seedBeforeBoot: (page) =>
            helpers.exports.seedSuperSyncCredentials(page, {
              baseUrl: url,
              accessToken: fake,
              encryptKey: password,
            }),
        },
      );
      stage = 'download';
      await client.sync.setupSuperSync({
        baseUrl: url,
        accessToken: fake,
        isEncryptionEnabled: true,
        waitForInitialSync: false,
      });
      editor = client;
      return client.page;
    }
    const find = (page) =>
      page.evaluate((title) => {
        let tasks;
        window.__e2eTestHelpers.store.subscribe((s) => (tasks = s.tasks)).unsubscribe();
        return tasks.ids.filter((id) => tasks.entities[id].title === title);
      }, marker);
    stage = 'reader';
    const freshReader = async () => {
      downloadedSeq = undefined;
      const before = downloads;
      const page = await open();
      stage = 'marker';
      await page.waitForFunction(
        (id) => {
          let tasks;
          window.__e2eTestHelpers.store.subscribe((s) => (tasks = s.tasks)).unsubscribe();
          return tasks.ids.includes(id);
        },
        markerId,
        // A fresh profile must download and decrypt multiple journal pages before NgRx exposes the marker.
        { timeout: 60000 },
      );
      const ids = await find(page);
      if (downloads <= before || !markerId || ids.length !== 1 || ids[0] !== markerId) throw Error();
      return page;
    };
    let page = await freshReader();
    if (observe) {
      if (target) throw Error();
      stage = 'observe';
      const { connect } = await import('../dist/core.js');
      const pull = connect({ SP_SYNC_URL:url, SP_SYNC_TOKEN:token, SP_ENCRYPTION_PASSWORD:password });
      let cursor;
      const sync = () => editor.sync.syncAndWait({timeout:20000}).catch(()=>{throw Error('SP_WEB_sync');});
      return await observe(async (seq, name, checkMenu) => {
        let failed;
        if (downloadedSeq !== seq) {
          try { await sync(); } catch (error) {
            if (!checkMenu) throw error;
            failed = error;
          }
        }
        cursor = await pull(cursor);
        if (checkMenu && cursor.seq === seq + 1) {
          await checkMenu(cursor.seq);
          seq = cursor.seq;
          // A read-only observer cannot upload SP's local tree initializer. Verify
          // the independently persisted tree from a new, empty browser profile.
          if (failed || downloadedSeq !== seq) {
            await editor.page.context().close();
            page = await freshReader();
            stage = 'observe';
          }
        } else if (failed) throw failed;
        if (cursor.seq !== seq || downloadedSeq !== seq) throw Error('SP_WEB_seq');
        await compareWebState(page, cursor.state, name);
        return seq;
      });
    }
    if (target) {
      stage = 'target';
      if (!/^SP-LAB-[\da-f-]{36}$/.test(target.title) || target.id === markerId) throw Error();
      await page.waitForFunction(
        ({ id, title }) => {
          let task;
          window.__e2eTestHelpers.store
            .subscribe((s) => (task = s.tasks.entities[id]))
            .unsubscribe();
          return (
            task?.title === title &&
            task.projectId === 'INBOX_PROJECT' &&
            !task.parentId &&
            !task.subTaskIds.length
          );
        },
        target,
        { timeout: 15000 },
      );
      const { connect } = await import('../dist/core.js');
      const pull = connect({ SP_SYNC_URL:url, SP_SYNC_TOKEN:token, SP_ENCRYPTION_PASSWORD:password });
      let cursor=await pull();
      const {id}=target, title=target.title+'-renamed';
      if (cursor.seq!==target.seq || cursor.state.task.entities[id]?.timeSpent!==0 ||
          Object.values(cursor.state.task.entities).some(t=>t.title.includes(title))) throw Error();
      await compareWebState(page,cursor.state,'baseline');
      const meta={entityType:'TASK',entityId:id,opType:'UPD'};
      const time={taskId:id,date:'2026-03-01',duration:60000};
      const edit={task:{id,changes:{title}}};
      for (const [actionType,payload] of [
        ['[Task Shared] updateTask',{actionPayload:edit,entityChanges:[]}],
        ['[TimeTracking] Sync time spent',{actionPayload:time,entityChanges:[{...meta,changes:time}]}],
      ]) {
        const timed=payload.actionPayload===time;
        posted=false;
        allowed={id,seq:cursor.seq,actionType,payload};
        stage=timed?'time':'rename';
        if (timed) await backfill(page, time);
        else await page.evaluate(action => window.__e2eTestHelpers.store.dispatch(action),
          {type:actionType,...edit,meta:{...meta,isPersistent:true}});
        await editor.sync.syncAndWait({timeout:15000});
        allowed=undefined;
        if (!posted || stage!=='ack') throw Error();
        stage='verify';
        const next=await pull(cursor);
        if (next.seq!==cursor.seq+1 || next.state.task.entities[id]?.title!==title ||
            !isDeepStrictEqual(next.state.task.entities[id].timeSpentOnDay,timed?{[time.date]:time.duration}:{}))
          throw Error();
        await compareWebState(page,next.state,'reverse');
        cursor=next;
        const cleanup = url===local && timed;
        const mcp=await openReader(url,token,password,undefined,cleanup ? randomUUID() : '',cleanup,cleanup);
        try {
          const item=await mcp.callTool({name:'get_task',arguments:{id}});
          if (item.isError || item.structuredContent?.seq!==cursor.seq ||
              item.structuredContent.data.title!==title || item.structuredContent.data.timeSpent!==(timed?time.duration:0))
            throw Error();
          if (url===local && timed) {
            const removed=await callOwned(mcp,{name:'delete_task',arguments:{expectedSeq:cursor.seq,id,title}},new Set([id]));
            if (removed.isError || removed.structuredContent.seq!==cursor.seq+1) throw Error();
          }
        } finally { await mcp.close(); }
      }
    }
    return true;
  } catch (error) {
    if (stage === 'observe') throw error;
    throw Error('SP_WEB_' + stage);
  } finally {
    await browser?.close().catch(() => {});
  }
}

export async function verifyCloudBrowser({ root, url, token, password, marker, markerId, target, observe }) {
  if (
    url !== cloud ||
    !token ||
    token.startsWith('sp_cap_') ||
    !password ||
    !markerId ||
    !/^SP-TEST-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(marker)
  )
    throw Error('SP_WEB_CONFIG');
  return run(root, { url, token, password, marker, markerId, target, observe });
}

// Compare the synchronized records, excluding local selection and UI state.
// Never print differences: the underlying records are decrypted.
export async function compareWebState(page, state, name, localStamps) {
  const expected = await page.evaluate(async (archive) => {
    let s;
    window.__e2eTestHelpers.store.subscribe(value => s = value).unsubscribe();
    const records = ({ids, entities}) => ({ids, entities});
    const result = {
      task: records(s.tasks), project: records(s.projects), tag: records(s.tag),
      note: s.note, simpleCounter: s.simpleCounter, taskRepeatCfg: s.taskRepeatCfg,
      planner: s.planner.days, section: s.section, boards: s.boards, metric: s.metric,
      timeTracking: s.timeTracking, menuTree: s.menuTree,
    };
    if (archive) {
      const read = req => new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(Error());
      });
      const db = await read(indexedDB.open('SUP_OPS'));
      try {
        for (const [key, table] of [['archiveYoung','archive_young'],['archiveOld','archive_old']]) {
          const row = await read(db.transaction(table).objectStore(table).get('current'));
          result[key] = row===undefined
            ? {task:{ids:[],entities:{}},timeTracking:{project:{},tag:{}},lastTimeTrackingFlush:0}
            : row.data;
        }
      } finally { db.close(); }
    }
    return result;
  }, /^(archive|restore)_task/.test(name));
  for (const [key, value] of Object.entries(expected)) {
    const slice = state[key];
    const actual = ['task','project','tag'].includes(key) ? {ids:slice.ids,entities:slice.entities}
      : key==='planner' ? slice.days : slice;
    // The task reducer stamps modified at replay time on each device.
    const wire = obj => JSON.parse(JSON.stringify(obj, function (k, v) {
      if (k === 'modified' && Number.isSafeInteger(v) &&
          (key === 'task' || key.startsWith('archive') || localStamps?.has(this.id))) return undefined;
      return v;
    }));
    if (name === 'agent' && key === 'taskRepeatCfg' && actual && value && !isDeepStrictEqual(wire(actual), wire(value))) {
      const a = wire(actual), b = wire(value);
      if (!isDeepStrictEqual(a.ids, b.ids)) throw Error('SP_WEB_rule_ids');
      for (const id of a.ids) {
        const x = a.entities[id], y = b.entities[id];
        if (!x || !y) throw Error('SP_WEB_rule_missing');
        for (const field of ['modified', 'created', 'priority', 'subTaskTemplates', ...Object.keys(DEFAULT_TASK_REPEAT_CFG)])
          if (!isDeepStrictEqual(x[field], y[field])) throw Error('SP_WEB_rule_' + field);
        if (!isDeepStrictEqual(x, y)) throw Error('SP_WEB_rule_other');
      }
      throw Error('SP_WEB_rule_metadata');
    }
    if (!value || !actual || !isDeepStrictEqual(wire(actual), wire(value)))
      throw Error('SP_WEB_' + key.toLowerCase());
  }
}
export async function verifyAgentState({ root, token, password, seq, archive }) {
  return run(root, { url: local, token, password, marker: 'Ствол', markerId: 's',
    observe: check => check(seq, archive ? 'archive_task' : 'agent') });
}

export async function verifyLocalBrowser({ root, token, password, marker, markerId }) {
  const mcp = await openReader(local, token, password, undefined, randomUUID());
  try {
    const status = await mcp.callTool({ name: 'sync_status', arguments: {} });
    const title = 'SP-LAB-' + randomUUID();
    const result = await mcp.callTool({
      name: 'create_task',
      arguments: { projectId: 'INBOX_PROJECT', expectedSeq: status.structuredContent.seq, title },
    });
    if (result.isError) throw Error('LAB_REPLAY');
    const target = {
      id: result.structuredContent.data.id,
      title,
      seq: result.structuredContent.seq,
    };
    await run(root, { url: local, token, password, marker, markerId, target });
  } finally {
    await mcp.close();
  }
}
