import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { requireValid } from './state';
import { z } from 'zod';

export const confirmationId = z.uuid().optional().describe(
  'Required to execute. First dryRun:true with final arguments. Show the plan and get explicit approval. ' +
  'Within 120s in the same session omit dryRun and add the returned confirmationId. ' +
  'Keep all other arguments identical, including omitted fields. If arguments change, preview again.',
);

const cascades = new Set([
  'delete_task', 'batch_delete_tasks', 'archive_task', 'delete_project',
  'delete_tag', 'delete_menu_folder', 'delete_recurrence',
]);

type Args = Record<string, unknown>;

export function previewOnly(name: string, env: NodeJS.ProcessEnv) {
  return cascades.has(name) && env.SP_EXCLUSIVE_WRITER !== 'true';
}

// Each stdio server owns one connection and one account. Never persist bearer confirmations.
export function confirmations() {
  let plan: { id: string; name: string; args: Args; expires: number; root: string } | undefined;
  return {
    check(name: string, input: Args, seq: number, root: string) {
      if (!cascades.has(name)) return input;
      const { confirmationId, dryRun, ...args } = input;
      if (dryRun) {
        requireValid(confirmationId === undefined, 'INVALID_PARAMS');
        plan = undefined;
        return input;
      }
      const pending = plan;
      plan = undefined;
      requireValid(pending && pending.id === confirmationId && pending.name === name &&
        pending.root === root && performance.now() < pending.expires &&
        args.expectedSeq === seq && isDeepStrictEqual(args, pending.args), 'CONFIRMATION_REQUIRED');
      return args;
    },
    issue(name: string, input: Args, data: unknown, root: string) {
      if (!cascades.has(name) || !input.dryRun) return data;
      const { dryRun: _, ...args } = input;
      const preview = data as { affectedIds?: string[]; ids?: string[] };
      const affectedIds = preview.affectedIds ?? preview.ids;
      requireValid(affectedIds?.length, 'CONTRACT');
      const id = randomUUID();
      plan = { name, args, id, expires: performance.now() + 120000, root };
      return { ...preview, operation: name, affectedIds, count: affectedIds.length,
        expectedSeq: args.expectedSeq, confirmationId: id, expiresAt: new Date(Date.now() + 120000).toISOString() };
    },
  };
}
