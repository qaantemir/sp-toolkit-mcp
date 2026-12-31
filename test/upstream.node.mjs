import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { compare } from '../scripts/upstream.mjs';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'sp-contract-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q');
  function commit(file, text) {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), text);
    git('add', '.');
    git('-c', 'user.name=test', '-c', 'user.email=test@example.org', 'commit', '--no-gpg-sign', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  }
  const schema = 'packages/shared-schema/src/schema-version.ts';
  const base = commit(schema, 'export const CURRENT_SCHEMA_VERSION = 4;');
  return { cwd, commit, schema, base };
}

test('documentation-only revision is compatible', (t) => {
  const { cwd, commit, base } = fixture(t);
  const candidate = commit('README.md', 'docs');
  assert.deepEqual(compare(cwd, base), { baseline: base, candidate, status: 'compatible', changes: {} });
});

test('schema bump and new persistent action block compatibility', (t) => {
  const { cwd, commit, schema, base } = fixture(t);
  commit(schema, 'export const CURRENT_SCHEMA_VERSION = 5;');
  const action = 'src/app/features/tasks/store/task.actions.ts';
  commit(action, 'export const meta = {isPersistent: true};');
  const result = compare(cwd, base);
  assert.equal(result.status, 'review-required');
  assert.deepEqual(result.changes, { schema: [schema], actions: [action] });
});
