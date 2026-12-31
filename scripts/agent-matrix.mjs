// Offline JSONL plan. Never starts a client or reads its configuration.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// The measured prompts and oracles are the original Russian fixtures.
const text = readFileSync(new URL('../docs/release/agent-evaluation.ru.md', import.meta.url), 'utf8');
const cases = text.split('\n').filter(line => /^\|\d/.test(line)).map(line => {
  const [, id, group, mode, prompt, oracle, end] = line.split('|');
  assert(end === '' && prompt && oracle && ['RO','RW','D','X'].includes(mode), line);
  return { id, group, mode, prompt, oracle };
});
const minimal = ['tasks','subtasks','planner','sync'];
const standard = [...minimal,'projects','tags','notes','recurrence','time_tracking'];
const full = [...standard,'habits','archive','workspace','settings'];
assert.deepEqual(new Set(cases.map(c => c.group)), new Set(full));
assert(cases.length >= 30 && new Set(cases.map(c => c.id)).size === cases.length);
for (const client of ['OpenCode','Hermes']) {
  for (const [profile, groups] of Object.entries({minimal, standard, full})) {
    for (const c of cases) {
      const expected = groups.includes(c.group) ? 'oracle' : 'profile-limit';
      console.log(JSON.stringify({ client, profile, ...c, expected, status: 'NOT_RUN' }));
    }
  }
}
