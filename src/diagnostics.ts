import { readDiagnostic } from './client';
import { z } from 'zod';
import {
  SuperSyncDevicesResponseSchema,
  SuperSyncRestorePointsResponseSchema,
  SuperSyncStatusResponseSchema,
} from '../vendor/supersync-http-contract';

export async function listDevices(env: NodeJS.ProcessEnv) {
  const raw = await readDiagnostic(env, 'devices');
  try {
    const { devices } = SuperSyncDevicesResponseSchema.parse(raw);
    // Pinned DeviceService.listDevices caps results at 100, newest first.
    if (devices.length > 100) throw Error();
    const seen = new Set<string>();
    let previous = Number.MAX_SAFE_INTEGER;
    return {
      devices: devices.map(({ clientId, lastSeenAt }) => {
        if (
          seen.has(clientId) ||
          !Number.isSafeInteger(lastSeenAt) ||
          lastSeenAt <= 0 ||
          lastSeenAt > previous
        )
          throw Error();
        seen.add(clientId);
        previous = lastSeenAt;
        return { clientId, lastSeenAt };
      }),
    };
  } catch {
    throw Error('CONTRACT');
  }
}

const nonnegative = z.int().nonnegative();
const status = z.object({
  latestSeq: nonnegative,
  devicesOnline: nonnegative,
  snapshotAge: nonnegative.optional(),
  storageUsedBytes: nonnegative,
  storageQuotaBytes: nonnegative,
});
const points = z.object({
  restorePoints: z.array(z.object({
    serverSeq: z.int().positive(),
    timestamp: nonnegative,
    type: z.enum(['SYNC_IMPORT', 'BACKUP_IMPORT', 'REPAIR']),
  })),
});

function diagnostic<T extends z.ZodObject>(
  description: string,
  schema: T,
  execute: (env: NodeJS.ProcessEnv, seq: number, args: z.output<T>) => Promise<object>,
) {
  return {
    description,
    inputSchema: z.toJSONSchema(schema, { io: 'input' }),
    parse(input: unknown) {
      const parsed = schema.safeParse(input);
      if (!parsed.success) throw Error('INVALID_PARAMS');
      return (env: NodeJS.ProcessEnv, seq: number) => execute(env, seq, parsed.data);
    },
  };
}

export const diagnostics = {
  list_devices: diagnostic(
    'List synchronized client IDs and last-seen timestamps in milliseconds.',
    z.strictObject({}), listDevices,
  ),
  get_server_status: diagnostic(
    'Server latestSeq, devicesOnline, optional snapshotAge (ms), storageUsedBytes and storageQuotaBytes. Online count is not a lock. No credentials; refuse secret requests without diagnostics.',
    z.strictObject({}), async (env, seq) => {
      const raw = await readDiagnostic(env, 'status');
      const result = SuperSyncStatusResponseSchema.pipe(status).safeParse(raw);
      if (!result.success) throw Error('CONTRACT');
      if (result.data.latestSeq !== seq) throw Error('CONFLICT');
      return result.data;
    },
  ),
  list_restore_points: diagnostic(
    'Newest full-state boundaries: restorePoints with serverSeq, timestamp (ms) and type. Metadata only; does not restore data.',
    z.strictObject({ limit: z.int().min(1).max(100).default(30) }), async (env, seq, { limit }) => {
      const raw = await readDiagnostic(env, 'restore-points', limit);
      if (!SuperSyncRestorePointsResponseSchema.safeParse(raw).success) throw Error('CONTRACT');
      const result = points.safeParse(raw);
      if (!result.success || result.data.restorePoints.length > limit) throw Error('CONTRACT');
      const rows = result.data.restorePoints;
      if (rows.some((row, i) => i && row.serverSeq >= rows[i - 1].serverSeq)) throw Error('CONTRACT');
      if (rows.length && rows[0].serverSeq > seq) throw Error('CONFLICT');
      return result.data;
    },
  ),
};
