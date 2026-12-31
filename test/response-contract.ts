import { z } from 'zod';

const seq = z.int().nonnegative();
const error = z.strictObject({
  code: z.enum([
    'INVALID_PARAMS', 'UNKNOWN_TOOL', 'AUTH', 'CONFIG', 'NETWORK', 'HTTP', 'CONTRACT',
    'GAP', 'ORDER', 'E2EE', 'SCHEMA', 'CLOCK', 'APPLIED_REFRESH', 'APPLIED_OUTBOX',
    'DECRYPT', 'SNAPSHOT', 'DELTA', 'UNSUPPORTED', 'NO_BASE', 'PAGE_LIMIT', 'REFERENCE',
    'HIERARCHY', 'ARCHIVE', 'REDUCER', 'CASCADE_CONFLICT', 'MISSING_SLICE', 'NOT_FOUND',
    'MISSING_TIME', 'RANGE', 'COUNTER', 'RESULT_LIMIT', 'RESPONSE_LIMIT', 'FORBIDDEN',
    'EXCLUSIVE_REQUIRED', 'CONFLICT', 'REJECTED', 'UNCONFIRMED', 'OUTBOX', 'PENDING',
    'BUSY', 'FAILED', 'CONFIRMATION_REQUIRED',
  ]),
  serverSeq: seq.optional(),
  operationId: z.string().optional(),
});
const success = z.strictObject({
  seq, checkedAt: z.iso.datetime(), data: z.record(z.string(), z.unknown()),
});
const failure = z.strictObject({ error, lastAcceptedSeq: seq.nullable() });
export const responseContract = z.union([success, failure, success.extend(failure.shape)]);

const id = z.string().min(1);
const date = z.iso.date();
const named = z.looseObject({ id, title: z.string() });
const task = named.extend({ projectId: id, isDone: z.boolean().optional(), timeSpent: seq.optional(), tagIds: z.array(id) });
const detail = task.extend({ subTaskIds: z.array(id).optional() });
const note = z.looseObject({ id, projectId: id.nullable() });
const page = (item: z.ZodType) => z.strictObject({ items: z.array(item), total: seq, offset: seq });
const tasks = page(task);
const dated = tasks.extend({ today: date });
const stats = z.strictObject({ entries: seq, ms: seq });
const plugin = z.strictObject({ id, isEnabled: z.boolean() });
export const readResults = {
  list_devices: z.strictObject({ devices: z.array(z.strictObject({ clientId: id, lastSeenAt: seq.positive() })).max(100) }),
  get_last_sync: z.strictObject({ seq, receivedAt: seq }),
  get_server_status: z.strictObject({ latestSeq: seq, devicesOnline: seq, snapshotAge: seq.optional(),
    storageUsedBytes: seq, storageQuotaBytes: seq }),
  list_restore_points: z.strictObject({ restorePoints: z.array(z.strictObject({
    serverSeq: seq.positive(), type: z.enum(['SYNC_IMPORT', 'BACKUP_IMPORT', 'REPAIR']), timestamp: seq,
  })) }),
  list_tasks: tasks, get_task: detail, search_tasks: tasks, get_inbox: tasks,
  get_today: dated, get_overdue: dated, get_upcoming: dated, get_planner: dated,
  list_link_attachments: page(z.strictObject({ id, url: z.url(), title: z.string().optional() })),
  list_issue_providers: page(plugin.extend({ issueProviderKey: id })),
  list_plugins: page(plugin), get_plugin_storage_stats: z.strictObject({ entries: seq, plugins: seq }),
  list_reminders: page(z.strictObject({ taskId: id, kind: z.enum(['schedule', 'deadline']), remindAt: seq })),
  list_legacy_reminders: page(z.strictObject({ id, type: id, relatedId: id, remindAt: seq })),
  list_projects: page(named), get_project: named.extend({ main: seq.optional(), backlog: seq.optional() }),
  list_menu: page(z.looseObject({ id, kind: id, parentId: id.nullable() })),
  list_boards: page(named.extend({ panelCount: seq })),
  list_sections: page(z.looseObject({ id, taskIds: z.array(id) })),
  get_project_tasks: tasks, get_project_backlog: tasks,
  list_tags: page(named), get_tag: named, get_tasks_by_tag: tasks,
  list_notes: page(note), get_note: note.extend({ content: z.string() }), search_notes: page(note),
  list_recurring_tasks: page(named), get_recurrence: named.extend({ repeatEvery: seq.optional() }),
  list_habits: page(named), get_habit: named, get_habit_history: page(z.strictObject({ date, value: z.number() })),
  get_habit_streak: z.strictObject({ streak: seq }),
  list_archived_tasks: tasks, get_archived_task: detail, search_archive: tasks,
  get_time_spent: z.strictObject({ ms: seq }), get_worklog: page(z.strictObject({ date, taskId: id, ms: seq })),
  get_work_sessions: page(z.looseObject({ tier: z.enum(['active', 'young', 'old']), date })),
  get_daily_stats: stats, get_project_stats: stats, get_tag_stats: stats,
  get_metric: z.strictObject({ metric: z.looseObject({}).nullable() }),
  get_task_settings: z.strictObject({ misc: z.looseObject({}), tasks: z.looseObject({}).optional() }),
  sync_status: z.looseObject({ seq, tasks: seq, tags: seq, projects: seq }),
  sync_pull: z.strictObject({ seq }), validate_state: z.strictObject({ valid: z.literal(true), scope: id }),
  get_schema_version: z.strictObject({ schemaVersion: seq }),
};
const receipt = z.strictObject({ id, operationId: id, status: z.literal('confirmed') });
const preview = z.strictObject({ id, affectedIds: z.array(id).nonempty(), status: z.literal('preview') });
const plan = preview.extend({
  operation: id, count: z.int().positive(), expectedSeq: seq,
  confirmationId: z.uuid(), expiresAt: z.iso.datetime(),
});
const timeSpent = z.int().nonnegative();
const occurrence = z.strictObject({
  id, date: z.iso.date(), ruleId: id, count: seq, operationIds: z.array(id),
  createdTaskIds: z.array(id), status: z.enum(['preview', 'confirmed', 'partial']),
});
const timer = z.strictObject({ id, sessionId: id, startedAt: seq, date: z.iso.date() });
const queue = z.strictObject({
  items: z.array(z.strictObject({
    command: id, operationId: id, expectedSeq: seq, prepared: z.boolean(),
    status: z.enum(['observed', 'pending', 'conflict']),
  })).max(1), total: seq.max(1),
});
const batch = z.strictObject({ status: z.literal('confirmed'), results: z.array(receipt).min(1).max(20) });
const batchResult = z.union([batch, batch.extend({
  status: z.enum(['confirmed', 'partial']), failedIndex: seq.nullable(), unattempted: seq,
})]);
const batchPreview = z.strictObject({ status: z.literal('preview'), count: seq, ids: z.array(id) });
const queued = receipt.extend({ status: z.literal('queued') });
export const flowResults = {
  generate_occurrence: occurrence,
  start_timer: timer,
  get_active_timer: z.strictObject({ timer: timer.extend({ detached: z.literal(true).optional() }).nullable() }),
  stop_timer: receipt.extend({ sessionId: id, duration: seq, date: z.iso.date() }),
  cancel_timer: z.strictObject({ id, sessionId: id, status: z.literal('cancelled') }),
  duplicate_task: receipt,
  prepare_task: queued, rebase_prepared_task: queued,
  cancel_prepared_task: receipt.extend({ status: z.literal('cancelled') }),
  get_pending_operations: queue, get_sync_conflicts: queue,
  sync_push: receipt, sync_now: z.union([queue, receipt]),
  batch_create_tasks: z.union([batchPreview, batchResult]),
  batch_update_tasks: z.union([batchPreview, batchResult]),
  batch_complete_tasks: z.union([batchPreview, batchResult]),
  batch_delete_tasks: z.union([plan.omit({ id: true }).extend({ ids: z.array(id) }), batchResult]),
};
export const commandResults = {
  receipt,
  complete_task: receipt.extend({ status: z.enum(['confirmed', 'partial']),
    operationIds: z.tuple([id, id]).optional(), occurrence: occurrence.optional() }),
  move_task: z.union([receipt, preview.extend({ timeSpent })]),
  restore_task: z.union([receipt, preview.extend({ timeSpent })]),
  delete_task: z.union([receipt, plan.extend({ timeSpent })]),
  delete_project: z.union([receipt, plan.extend({ sessionDates: z.array(z.iso.date()) })]),
  delete_tag: z.union([receipt, plan]),
  delete_menu_folder: z.union([receipt, plan]),
  delete_recurrence: z.union([receipt, plan]),
  archive_task: z.union([receipt, plan.extend({ timeSpent, sessionDays: z.array(z.strictObject({
    contextType: z.enum(['PROJECT', 'TAG']), id, date: z.iso.date(),
  })) })]),
};
