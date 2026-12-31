import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { diagnostics, listDevices } from '../src/diagnostics';

const env = {
  SP_SYNC_URL: 'https://sync.invalid/base/',
  SP_SYNC_TOKEN: 'synthetic',
  SP_ENCRYPTION_PASSWORD: 'unused',
};
const row = { clientId: 'B_lab-1', lastSeenAt: 1700000000000 };
const request = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubEnv('NODE_TLS_REJECT_UNAUTHORIZED', '1');
  vi.stubGlobal('fetch', request);
});
afterEach(() => {
  vi.unstubAllGlobals();
  request.mockReset();
  vi.unstubAllEnvs();
});

test('authenticated fixed GET returns only public device activity', async () => {
  request.mockResolvedValueOnce(
    Response.json({ extra: true, devices: [{ ...row, name: 'private' }] }),
  );
  expect(await listDevices(env)).toEqual({ devices: [row] });
  expect(request).toHaveBeenCalledExactlyOnceWith('https://sync.invalid/base/api/sync/devices', {
    method: 'GET',
    redirect: 'error',
    signal: expect.any(AbortSignal),
    headers: { Authorization: 'Bearer synthetic' },
  });
  request.mockResolvedValueOnce(Response.json({ devices: [] }));
  expect(await listDevices({ ...env, SP_SYNC_URL: 'http://127.0.0.1:8080' })).toEqual({
    devices: [],
  });
});

test('invalid configuration never sends credentials', async () => {
  for (const SP_SYNC_URL of [
    'http://sync.invalid',
    'https://user@sync.invalid',
    'https://sync.invalid/?q',
    'https://sync.invalid/#fragment',
    'bad',
  ]) {
    await expect(listDevices({ ...env, SP_SYNC_URL })).rejects.toThrow('CONFIG');
  }
  for (const SP_SYNC_TOKEN of ['', 'sp_cap_test']) {
    await expect(listDevices({ ...env, SP_SYNC_TOKEN })).rejects.toThrow('CONFIG');
  }
  vi.stubEnv('NODE_TLS_REJECT_UNAUTHORIZED', '0');
  await expect(listDevices(env)).rejects.toThrow('CONFIG');
  expect(request).not.toHaveBeenCalled();
});

test('rejects invalid envelopes, ids, timestamps, order, duplicates and oversized data', async () => {
  for (const devices of [
    null,
    {},
    [row, row],
    [{ ...row, clientId: 'a/b' }],
    [{ ...row, clientId: 'a'.repeat(256) }],
    [{ clientId: 'a' }],
    ...[-1, 0, 1.5, 2 ** 53, '123'].map((lastSeenAt) => [{ ...row, lastSeenAt }]),
    [{ clientId: 'a', lastSeenAt: 1 }, row],
    Array.from({ length: 101 }, (_, i) => ({ ...row, clientId: String(i) })),
  ]) {
    request.mockResolvedValueOnce(Response.json({ devices }));
    await expect(listDevices(env)).rejects.toThrow(/^CONTRACT$/);
  }
  request.mockResolvedValueOnce(new Response('private'));
  await expect(listDevices(env)).rejects.toThrow(/^CONTRACT$/);
  request.mockResolvedValueOnce(new Response(' '.repeat(65536) + '{"devices":[]}'));
  await expect(listDevices(env)).rejects.toThrow(/^RESPONSE_LIMIT$/);
});

test('server metrics are projected only for the verified journal tip', async () => {
  const read = diagnostics.get_server_status.parse({});
  const info = { latestSeq: 3, devicesOnline: 1, storageQuotaBytes: 500, storageUsedBytes: 50 };
  request.mockResolvedValueOnce(Response.json({ ...info, snapshotAge: 2, extra: 'private' }));
  expect(await read(env, 3)).toEqual({ ...info, snapshotAge: 2 });
  expect(request.mock.calls[0][0]).toBe('https://sync.invalid/base/api/sync/status');
  request.mockResolvedValueOnce(Response.json(info));
  await expect(read(env, 2)).rejects.toThrow('CONFLICT');
  for (const change of [{ devicesOnline: -1 }, { snapshotAge: 1.5 }, { storageUsedBytes: 2 ** 53 }]) {
    request.mockResolvedValueOnce(Response.json({ ...info, ...change }));
    await expect(read(env, 3)).rejects.toThrow('CONTRACT');
  }
  expect(() => diagnostics.get_server_status.parse({ url: 'https://other.invalid' })).toThrow('INVALID_PARAMS');
});

test('restore boundaries are ordered, bounded and omit opaque descriptions and client IDs', async () => {
  const tool = diagnostics.list_restore_points;
  for (const limit of [0, 101, 1.5, '2']) expect(() => tool.parse({ limit })).toThrow('INVALID_PARAMS');
  const read = tool.parse({ limit: 2 });
  const repair = { serverSeq: 3, type: 'REPAIR', timestamp: 200 };
  const initial = { serverSeq: 1, type: 'SYNC_IMPORT', timestamp: 100 };
  const reply = (rows: object[]) => request.mockResolvedValueOnce(Response.json({
    restorePoints: rows.map(r => ({ ...r, clientId: 'private', description: 'private' })),
  }));
  reply([repair, initial]);
  expect(await read(env, 3)).toEqual({ restorePoints: [repair, initial] });
  expect(request.mock.calls[0][0]).toBe('https://sync.invalid/base/api/sync/restore-points?limit=2');
  reply([repair]);
  await expect(read(env, 2)).rejects.toThrow('CONFLICT');
  for (const rows of [[initial, repair], [repair, repair], [repair, initial, initial],
    [{ ...initial, type: 'UNKNOWN' }], [{ ...initial, serverSeq: 0 }]]) {
    reply(rows);
    await expect(read(env, 3)).rejects.toThrow('CONTRACT');
  }
});

test('sanitizes transport, redirect and authorization failures', async () => {
  for (const status of [401, 403, 302, 500]) {
    request.mockResolvedValueOnce(new Response('private', { status }));
    await expect(listDevices(env)).rejects.toThrow(
      [401, 403].includes(status) ? /^AUTH$/ : /^HTTP$/,
    );
  }
  request.mockRejectedValueOnce(Error('private'));
  await expect(listDevices(env)).rejects.toThrow(/^NETWORK$/);
});
