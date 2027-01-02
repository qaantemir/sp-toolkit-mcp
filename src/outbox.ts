import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, openSync, closeSync, constants, fstatSync, type Stats } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { decrypt, encrypt } from '../vendor/encryption';
import { requireValid } from './state';

export type BatchStep = {
  action: keyof typeof import('./commands').commands;
  input: Record<string,unknown>;
  itemIndex: number;
  parent?: number;
  task?: number;
};
export type Batch = {
  root:string; request:string; seq:number; steps:BatchStep[];
  results:{id:string;operationId:string;status:'confirmed'}[];
};
export type Intent = { name: string; input: Record<string, unknown>; batch?: {id:string; index:number} };
export type Pending = {
  intent: Intent;
  body: string;
  root: string;
  prepared?: boolean;
  outcome?: string;
  unclaimed?: boolean;
  rejection?: {
    code: 'CONFLICT' | 'REJECTED';
    through: number;
    retry?: {seq:number; clock:Record<string,number>; outcome:string};
  };
};
export type Timer = {
  sessionId: string;
  id: string;
  startedAt: number;
  date: string;
  root: string;
  proof?: {seq:number;clock:Record<string,number>;outcome:string};
};

function privateDirectory(dir: string, uid: number) {
  requireValid(isAbsolute(dir), 'CONFIG');
  let path: string = sep;
  for (const part of dir.split(sep)) {
    if (!part || part === '.') continue;
    requireValid(part !== '..', 'CONFIG');
    path = join(path, part);
    if (!lstatSync(path, { throwIfNoEntry: false }))
      mkdirSync(path, { recursive: true, mode: 0o700 });
    const stat = lstatSync(path);
    // SQLite reopens by name. No replaceable ancestors; allow sticky /tmp.
    requireValid(
      stat.isDirectory() &&
        (stat.uid === uid || stat.uid === 0) &&
        (!(stat.mode & 0o022) || stat.mode & 0o1000),
      'CONFIG',
    );
  }
  const stat = lstatSync(path);
  requireValid(stat.uid === uid && (stat.mode & 0o7777) === 0o700, 'CONFIG');
  return path;
}

function privateFile(file: Stats, uid: number) {
  requireValid(
    file.isFile() && file.uid === uid && file.nlink === 1 && (file.mode & 0o7777) === 0o600,
    'OUTBOX',
  );
}

// One unconfirmed head per device: no successor can safely reuse its clock.
export function defaultStateDir(home: string) {
  const root = join(home, '.local', 'state');
  const legacy = join(root, 'supersync-mcp');
  const current = join(root, 'sp-toolkit-mcp');
  if (!lstatSync(legacy, { throwIfNoEntry: false })) return current;
  requireValid(!lstatSync(current, { throwIfNoEntry: false }), 'CONFIG');
  return legacy;
}

export function outbox(env: NodeJS.ProcessEnv, origin: string) {
  const password = env.SP_ENCRYPTION_PASSWORD ?? '';
  requireValid(password.trim() && env.SP_CLIENT_ID && env.SP_SYNC_TOKEN, 'CONFIG');
  const writable = env.SP_MODE === 'read-write';
  const destructive = env.SP_ALLOW_DESTRUCTIVE_OPERATIONS === 'true';
  const key = createHash('sha256')
    .update(JSON.stringify([origin, env.SP_CLIENT_ID]))
    .digest('hex');
  const binding = createHash('sha256')
    .update(JSON.stringify([key, env.SP_SYNC_TOKEN]))
    .digest('hex');
  function access<T>(fn: (db: DatabaseSync) => T) {
    requireValid(writable, 'FORBIDDEN');
    const uid = process.geteuid?.();
    requireValid(uid !== undefined && constants.O_NOFOLLOW, 'CONFIG');
    let path: string;
    try {
      const dir = env.SP_STATE_DIR ?? defaultStateDir(homedir());
      path = join(privateDirectory(dir, uid), 'pending.sqlite');
    } catch {
      throw Error('CONFIG');
    }
    try {
      for (const suffix of ['', '-journal', '-wal', '-shm']) {
        const file = lstatSync(path + suffix, { throwIfNoEntry: false });
        if (file) privateFile(file, uid);
      }
      const fd = openSync(
        path,
        constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        0o600,
      );
      try {
        privateFile(fstatSync(fd), uid);
      } finally {
        closeSync(fd);
      }
      const db = new DatabaseSync(path);
      try {
        db.exec('PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL');
        requireValid(db.prepare('PRAGMA user_version').get()?.user_version === 0, 'OUTBOX');
        db.exec(
          'CREATE TABLE IF NOT EXISTS pending(device TEXT PRIMARY KEY, sealed TEXT NOT NULL)',
        );
        return fn(db);
      } finally {
        db.close();
      }
    } catch {
      throw Error('OUTBOX');
    }
  }
  const timerKey = key + ':timer';
  async function read<T>(slot: string) {
    const sealed = access(
      (db) => db.prepare('SELECT sealed FROM pending WHERE device=?').get(slot)?.sealed,
    );
    if (sealed === undefined) return;
    requireValid(typeof sealed === 'string', 'OUTBOX');
    try {
      const saved = JSON.parse(await decrypt(sealed, password));
      requireValid(
        saved.binding === binding && (saved.slot ?? key) === slot &&
          saved.value && typeof saved.value === 'object' && !Array.isArray(saved.value),
        'OUTBOX',
      );
      return { value: saved.value as T, sealed };
    } catch {
      throw Error('OUTBOX');
    }
  }
  async function start(value: Timer) {
    const sealed = await encrypt(JSON.stringify({ binding, slot: timerKey, value }), password);
    const count = access(
      (db) =>
        db
          .prepare(
            'INSERT OR IGNORE INTO pending SELECT ?,? WHERE NOT EXISTS (SELECT 1 FROM pending WHERE device=?)',
          )
          .run(timerKey, sealed, key).changes,
    );
    requireValid(count === 1, 'CONFLICT');
  }
  const batchSlot = (id:string) => key + ':batch:' + createHash('sha256').update(id).digest('hex');
  const loadBatch = (id:string) => read<Batch>(batchSlot(id));
  async function startBatch(id:string,value:Batch) {
    const slot = batchSlot(id);
    const sealed = await encrypt(JSON.stringify({binding,slot,value}),password);
    const count = access(db=>db.prepare(
      'INSERT OR IGNORE INTO pending SELECT ?,? WHERE NOT EXISTS (SELECT 1 FROM pending WHERE device=?)'
    ).run(slot,sealed,key).changes);
    requireValid(count===1,'CONFLICT');
  }
  async function accept(sealed:string,id:string,operationId:string) {
    const head = await read<Pending>(key);
    requireValid(head?.sealed===sealed,'OUTBOX');
    const batch = head.value.intent.batch;
    if (!batch) return confirmed(sealed);
    const saved = await loadBatch(batch.id);
    requireValid(saved && saved.value.results.length===batch.index,'OUTBOX');
    const slot = batchSlot(batch.id);
    const value = saved.value;
    value.results.push({id,operationId,status:'confirmed'});
    const updated = await encrypt(JSON.stringify({binding,slot,value}),password);
    // A crash must never leave a confirmed create without its ID for subsequent children.
    return access(db=>{
      db.exec('BEGIN IMMEDIATE');
      try {
        requireValid(db.prepare('DELETE FROM pending WHERE device=? AND sealed=?').run(key,sealed).changes===1,'OUTBOX');
        requireValid(db.prepare('UPDATE pending SET sealed=? WHERE device=? AND sealed=?')
          .run(updated,slot,saved.sealed).changes===1,'OUTBOX');
        db.exec('COMMIT');
        return true;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    });
  }
  async function save(value: Pending, timer?: string) {
    const batch = value.intent.batch;
    const progress = batch && await loadBatch(batch.id);
    if (batch) requireValid(progress && progress.value.results.length===batch.index &&
      progress.value.steps[batch.index]?.action===value.intent.name && progress.value.root===value.root &&
      progress.value.seq+batch.index===value.intent.input.expectedSeq,'CONFLICT');
    const sealed = await encrypt(JSON.stringify({ binding, value }), password);
    const count = access(
      (db) =>
        db
          .prepare(
            `INSERT OR IGNORE INTO pending SELECT ?,? WHERE (SELECT sealed FROM pending WHERE device=?) IS ?
             AND (SELECT sealed FROM pending WHERE device=?) IS ?`,
          )
          .run(key, sealed, timerKey, timer ?? null,batch ? batchSlot(batch.id) : null,progress?.sealed ?? null).changes,
    );
    requireValid(count === 1, 'PENDING');
    return sealed;
  }
  async function replace(previous: string, value: Pending) {
    const sealed = await encrypt(JSON.stringify({ binding, value }), password);
    const count = access(
      (db) =>
        db
          .prepare('UPDATE pending SET sealed=? WHERE device=? AND sealed=?')
          .run(sealed, key, previous).changes,
    );
    requireValid(count === 1, 'CONFLICT');
    return sealed;
  }
  function confirmed(sealed: string) {
    return access(db=>db.prepare('DELETE FROM pending WHERE device=? AND sealed=?').run(key,sealed).changes===1);
  }
  async function confirmStop(sealed:string) {
    const head=await read<Pending>(key);
    const timer=await read<Timer>(timerKey);
    requireValid(head?.sealed===sealed && timer && head.value.intent.name==='stop_timer' &&
      head.value.intent.input.sessionId===timer.value.sessionId,'OUTBOX');
    requireValid(destructive || head.value.intent.input.endedAt===undefined,'FORBIDDEN');
    // Both encrypted rows must still match at the instant they are removed.
    const count=access(db=>db.prepare(
      `DELETE FROM pending WHERE device IN (?,?)
       AND EXISTS (SELECT 1 FROM pending WHERE device=? AND sealed=?)
       AND EXISTS (SELECT 1 FROM pending WHERE device=? AND sealed=?)`
    ).run(key,timerKey,key,sealed,timerKey,timer.sealed).changes);
    requireValid(count===2,'OUTBOX');
  }
  function cancel(sealed: string) {
    requireValid(destructive, 'FORBIDDEN');
    const count = access(
      (db) =>
        db
          .prepare(
            'DELETE FROM pending WHERE device=? AND sealed=? AND NOT EXISTS (SELECT 1 FROM pending WHERE device=?)',
          )
          .run(timerKey, sealed, key).changes,
    );
    requireValid(count === 1, 'CONFLICT');
  }
  return {
    startBatch,
    loadBatch,
    accept,
    save,
    replace,
    load: () => read<Pending>(key),
    isCurrent: (sealed: string) =>
      access((db) => !!db.prepare('SELECT 1 FROM pending WHERE device=? AND sealed=?').get(key, sealed)),
    confirmed,
    confirmStop,
    start,
    cancel,
    timer: () => read<Timer>(timerKey),
  };
}
