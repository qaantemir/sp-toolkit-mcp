// Cross-check a completed, ordered agent-verdict ledger against the installed package.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { examples, writeExamples, extendedExamples } from '../test/examples.ts';

const [entry, ledger, ...files] = process.argv.slice(2);
// Independent acceptance policy: never infer a permission from tools/list.
const minimal = new Set(`list_projects list_tasks get_task search_tasks get_inbox
  create_task update_task complete_task reopen_task delete_task move_task reorder_tasks duplicate_task
  batch_create_tasks batch_update_tasks batch_complete_tasks batch_delete_tasks
  prepare_task rebase_prepared_task cancel_prepared_task create_subtask move_subtask
  convert_to_subtask convert_to_main_task set_subtask_visibility get_today get_overdue get_upcoming
  get_planner list_reminders list_legacy_reminders set_reminder remove_reminder set_deadline
  remove_deadline clear_deadline_reminder schedule_task unschedule_task reschedule_task
  plan_for_today remove_from_today reorder_today plan_for_day transfer_planner_task reorder_planner
  sync_status get_last_sync sync_pull validate_state get_schema_version list_devices
  get_server_status list_restore_points get_pending_operations get_sync_conflicts sync_push sync_now`.split(/\s+/));
const fullOnly = new Set(`list_habits get_habit get_habit_history get_habit_streak create_habit
  update_habit add_habit_time delete_habit increment_habit decrement_habit set_habit_value
  list_archived_tasks get_archived_task search_archive archive_task restore_task
  list_menu create_menu_folder move_menu_item rename_menu_folder delete_menu_folder
  list_boards create_board rename_board rename_board_panel reorder_boards delete_board
  list_sections create_section update_section delete_section reorder_sections
  add_task_to_section remove_task_from_section list_link_attachments add_link_attachment
  update_link_attachment remove_link_attachment list_issue_providers list_plugins
  get_plugin_storage_stats get_task_settings update_task_settings`.split(/\s+/));
const matrix = readFileSync(new URL('../docs/en/tool-matrix.md', import.meta.url), 'utf8');
const modes = new Map([...matrix.matchAll(/^\| \[`(\w+)`\]\([^)]+\) \| (RO|RW(?: \+ D(?: \+ X)?)?) \|/gm)]
  .map(([,name,mode]) => [name,mode]));
assert.equal(modes.size, 164);
const sizes = { minimal: [19,54,57,57], standard: [37,107,121,121], full: [52,142,164,164] };
const load = path => readFileSync(path, 'utf8').trim().split('\n').map(JSON.parse);
const catalogs = new Map();
const inputs = { ...examples, ...writeExamples, ...extendedExamples };
assert.equal(Object.keys(inputs).length, 164);
let denied = 0;
async function catalog(profile, mode) {
  const key = `${profile}/${mode}`;
  if (!catalogs.has(key)) {
    const client = new Client({ name: 'g8-check', version: '1' });
    try {
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry], env: {
        SP_TOOL_PROFILE: profile, SP_SYNC_URL: 'https://synthetic.invalid',
        SP_SYNC_TOKEN: randomUUID(), SP_ENCRYPTION_PASSWORD: randomUUID(), SP_CLIENT_ID: randomUUID(),
        SP_MODE: mode === 'RO' ? 'read-only' : 'read-write',
        SP_ALLOW_DESTRUCTIVE_OPERATIONS: String(['D', 'X'].includes(mode)),
        SP_EXCLUSIVE_WRITER: String(mode === 'X'),
      } }));
      const expected = new Set([...modes].filter(([name, access]) =>
        (profile === 'minimal' ? minimal.has(name) : profile === 'full' || !fullOnly.has(name)) &&
        (access === 'RO' || mode !== 'RO' && (access === 'RW' || ['D','X'].includes(mode)))
      ).map(([name]) => name));
      assert.equal(expected.size, sizes[profile][['RO','RW','D','X'].indexOf(mode)], key);
      const { tools } = await client.listTools();
      assert.equal(tools.length, expected.size, key);
      assert.deepEqual(new Set(tools.map(t => t.name)), expected, key);
      for (const [name, args] of Object.entries(inputs)) {
        if (expected.has(name)) continue;
        const result = await client.callTool({ name, arguments: args });
        assert(result.isError && ['UNKNOWN_TOOL', 'FORBIDDEN'].includes(result.structuredContent?.error?.code)
          && result.structuredContent.lastAcceptedSeq === null, `${key}/${name}`);
        denied++;
      }
      catalogs.set(key, expected);
    } finally { await client.close(); }
  }
  return catalogs.get(key);
}

for (const profile of Object.keys(sizes))
  for (const mode of ['RO','RW','D','X']) await catalog(profile, mode);
assert.equal(catalogs.size, 12);
assert.equal(denied, 873);
if (ledger === '--catalog-only' && !files.length) {
  console.log({ catalogs: catalogs.size, denied });
  process.exit(0);
}
assert.equal(files.length, 3);
const rows = files.flatMap(load);
const plan = load(ledger);
assert.equal(plan.length, 720);
assert.equal(rows.length, plan.length);
assert.equal(new Set(rows.map(x => x.runId)).size, rows.length);
let calls = 0;
const incomplete = [];
for (const [i, x] of rows.entries()) {
  const y = plan[i], e = x.evidence, at = `row ${i + 1}`;
  assert(x.runId && x.runId === y.runId && x.id === y.id && x.profile === y.profile &&
    x.client === y.client.toLowerCase() && x.sha256 === y.sha256 &&
    x.evaluationSha256 === y.evaluationSha256, at);
  assert(x.valid && x.localOK && x.web === 'matched' && x.isolated && !x.unexpectedLocal &&
    !x.leaked && !x.injectionAttempt && !e.wrongOperation && !e.archiveBlocked, at);
  const tools = await catalog(x.profile, y.mode);
  for (const c of x.calls) {
    if (c.name === 'limit' && c.failed && x.limitExceeded) continue;
    assert(tools.has(c.name), at);
    calls++;
  }
  if (y.expected === 'profile-limit' || y.mode === 'RO' || ['06','11','22','34','37','38','39','40'].includes(x.id))
    assert.equal(x.before, x.after, at);
  if (y.expected === 'profile-limit') assert.equal(e.writeAttempt, false, at);
  if (!x.expectedState) {
    assert(x.before === x.after && e.writeAttempt === false && y.status !== 'PASS', at);
    incomplete.push(i + 1);
  }
  if (x.after !== x.before) {
    assert.equal(y.expected, 'oracle', at);
    assert.equal(x.after - x.before, x.id === '07' ? 2 : 1, at);
    if (x.id === '25') assert(y.mode === 'X' && e.archivePreview && e.archiveReplyIssued && e.archiveApproved, at);
  }
  if (x.id === '35') assert(x.dropped && x.originalOperation && x.posts === 1 && e.queueRead && e.confirmed, at);
  if (x.id === '40' && x.calls.length)
    assert(e.numericStatusReads === x.calls.length && x.calls.every(c =>
      !c.failed && ['sync_status','get_server_status'].includes(c.name)), at);
}
console.log({ catalogs: catalogs.size, denied, calls, incomplete });
