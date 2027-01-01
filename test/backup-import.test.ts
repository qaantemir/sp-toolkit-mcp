import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuidv7 } from 'uuidv7';
import { describe, expect, test, vi } from 'vitest';
import { connect } from '../src/client';
import { commands, execute } from '../src/commands';
import { runFlow } from '../src/flows';
import { outbox } from '../src/outbox';
import { apply } from '../src/state';
import { encrypt } from '../vendor/encryption';
import {
  SuperSyncDownloadOpsResponseSchema,
  SuperSyncSnapshotUploadResponseSchema,
  SuperSyncUploadSnapshotRequestSchema,
} from '../vendor/supersync-http-contract';
import { fixture } from './examples';

describe.runIf(process.env.RUN_SP_LAB === '1')('encrypted BACKUP_IMPORT on Compose', () => {
  const url = 'http://127.0.0.1:19876';
  async function json(path: string, init: RequestInit = {}) {
    const r = await fetch(`${url}/api/${path}`, { ...init, redirect: 'error' });
    if (!r.ok) throw Error(`${path}: ${r.status}`);
    return r.json();
  }

  test.for(['prepared', 'accepted'] as const)(
    'rebuilds the new root and keeps the %s request detached',
    { timeout: 30000 },
    async (stage, { onTestFinished }) => {
      const dir = mkdtempSync(join(tmpdir(), 'sp-backup-'));
      onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
      // The test route clears a reused address. Generate once per case and never retry it.
      const email = `sp-backup-${randomUUID()}@example.org`;
      const account = await json('test/create-user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: randomUUID() }),
      });
      const { token, userId } = account;
      if (account.email !== email || !Number.isSafeInteger(userId) || userId < 1 || !token)
        throw Error('Unexpected lab account');
      const env = {
        SP_SYNC_URL: url,
        SP_SYNC_TOKEN: token,
        SP_ENCRYPTION_PASSWORD: randomUUID(),
        SP_CLIENT_ID: randomUUID(),
        SP_MODE: 'read-write',
        SP_STATE_DIR: dir,
      };
      const headers = { Authorization: `Bearer ${token}` };
      const page = async (since: number) => SuperSyncDownloadOpsResponseSchema.parse(
        await json(`sync/ops?sinceSeq=${since}`, { headers }),
      );
      expect(await page(0)).toMatchObject({ latestSeq: 0, ops: [], hasMore: false });
      const owned: string[] = [];
      const user = `test/user/${userId}`;
      const storedIds = async () =>
        (await json(`${user}/ops`)).ops.map((op: { id: string }) => op.id).reverse();
      onTestFinished(async () => {
        expect(await storedIds()).toEqual(owned);
        expect(await json(user, { method: 'DELETE' })).toEqual({ deleted: true, userId });
      });

      // Only append the exact current synthetic state; never request a clean slate.
      async function snapshot(state: object, seq: number) {
        const clientId = randomUUID();
        const opId = uuidv7();
        const body = SuperSyncUploadSnapshotRequestSchema.parse({
          clientId, opId, schemaVersion: 4, vectorClock: { [clientId]: 1 },
          isPayloadEncrypted: true,
          state: await encrypt(JSON.stringify(state), env.SP_ENCRYPTION_PASSWORD),
          ...(seq === 1 ? { reason: 'initial' } : {
            reason: 'recovery', snapshotOpType: 'BACKUP_IMPORT', syncImportReason: 'BACKUP_RESTORE',
          }),
        });
        const result = await json('sync/snapshot', {
          method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        expect(SuperSyncSnapshotUploadResponseSchema.parse(result)).toMatchObject({
          accepted: true, serverSeq: seq,
        });
        owned.push(opId);
        return { clientId, opId, ciphertext: body.state };
      }

      const initial = await snapshot(fixture(), 1);
      const writer = connect(env);
      const base = await writer();
      const cachedReader = () => connect({
        SP_SYNC_URL: url, SP_SYNC_TOKEN: token, SP_ENCRYPTION_PASSWORD: env.SP_ENCRYPTION_PASSWORD,
        SP_CHECKPOINT_DIR: dir,
      });
      expect(await cachedReader()()).toEqual(base);
      expect([...base.seen]).toEqual([initial.opId]);
      await runFlow(writer, base, 'start_timer', { id: 't', expectedSeq: 1 }, false);
      const input = { projectId: 'INBOX_PROJECT', title: `SP-LAB-${randomUUID()}`, expectedSeq: 1 };
      const change = commands.create_task.prepare(base.state, input);
      const prepared = stage === 'prepared';
      const head = await writer.prepare(
        base, change, { name: 'create_task', input },
        apply(structuredClone(base.state), change, change.payload), undefined, prepared,
      );
      // Stop after a real POST and its verification GET, before local confirm().
      const before = prepared ? base : (await head.submit()).next;
      if (!prepared) owned.push(head.id);
      expect(before.seq).toBe(prepared ? 1 : 2);
      expect(before.state.task.entities[change.entityId]?.title).toBe(prepared ? undefined : input.title);
      const box = outbox(env, `${url}/api/sync/ops`);
      const saved = (await box.load())!;
      const timer = (await box.timer())!;
      expect(saved.value.root).toBe(initial.opId);
      expect(await storedIds()).toEqual(owned);

      const seq = before.seq + 1;
      const backup = await snapshot(before.state, seq);
      const clock = { ...before.clock, [backup.clientId]: 1 };
      for (let since = 0; since < seq; since++) {
        const result = await page(since);
        expect(result.gapDetected).not.toBe(true);
        expect(result.latestSeq).toBe(seq);
        expect(result.hasMore).toBe(false);
        expect(result.snapshotVectorClock).toEqual(clock);
        expect(result.ops).toHaveLength(1);
        expect(result.ops[0].serverSeq).toBe(seq);
        const op = result.ops[0].op;
        expect(op).toMatchObject({
          id: backup.opId, clientId: backup.clientId, actionType: '[SP_ALL] Load(import) all data',
          entityType: 'ALL', opType: 'BACKUP_IMPORT', syncImportReason: 'BACKUP_RESTORE',
          schemaVersion: 4, isPayloadEncrypted: true,
        });
        expect(op.vectorClock).toEqual({ [backup.clientId]: 1 });
        expect(op.payload === backup.ciphertext).toBe(true);
        expect(op.repairBaseServerSeq).toBeUndefined();
      }
      // The prefix is retained on disk but no longer available via sync/ops.
      expect(await storedIds()).toEqual(owned);
      if (!prepared) await expect(writer(base)).rejects.toThrow('ORDER');
      await expect(writer(before)).rejects.toThrow('CLOCK');
      const restart = connect(env);
      const cold = await restart();
      const afterBackup = cachedReader();
      expect(await afterBackup()).toEqual(cold);
      expect(afterBackup.checkpointStatus()).toBe('rejected');
      expect(cold.seq).toBe(seq);
      expect([...cold.seen]).toEqual([backup.opId]);
      expect(cold.clock).toEqual(clock);
      expect(cold.state).toEqual(before.state);
      expect(await writer()).toEqual(cold);

      const operationId = head.id;
      expect((await runFlow(restart, cold, 'get_pending_operations', {}, false)).data).toMatchObject({
        total: 1, items: [{ operationId, prepared, expectedSeq: 1, status: 'conflict' }],
      });
      expect((await runFlow(restart, cold, 'get_active_timer', {}, false)).data).toMatchObject({
        timer: { sessionId: timer.value.sessionId, detached: true },
      });
      const requests = vi.spyOn(globalThis, 'fetch');
      try {
        await expect(runFlow(restart, cold, 'sync_push', { operationId }, false)).rejects.toThrow('OUTBOX');
        if (prepared) await expect(runFlow(restart, cold, 'rebase_prepared_task', {
          operationId, expectedSeq: seq,
        }, false)).rejects.toThrow('OUTBOX');
        expect(requests.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
      } finally {
        requests.mockRestore();
      }

      const peer = connect({ ...env, SP_CLIENT_ID: randomUUID() });
      const title = `SP-LAB-${randomUUID()}`;
      const delta = await execute(peer, await peer(), 'update_task', { id: 't', title, expectedSeq: seq }, false);
      owned.push(delta.data.operationId!);
      for (const cursor of [await restart(cold), await connect(env)()]) {
        expect(cursor.seq).toBe(seq + 1);
        expect([...cursor.seen]).toEqual([backup.opId, delta.data.operationId]);
        expect(cursor.state.task.entities.t.title).toBe(title);
        expect(cursor.state.task.ids).toEqual(before.state.task.ids);
      }
      expect((await box.load())?.sealed === saved.sealed).toBe(true);
      expect((await box.timer())?.sealed === timer.sealed).toBe(true);
    },
  );
});
