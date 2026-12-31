// One ordered repetition, one new lab account per case. Never overwrite an attempt.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative } from 'node:path';
import pkg from '../package.json' with { type: 'json' };
import { verdict } from './agent-verdict.mjs';
import { evaluationRevision } from './agent-revision.mjs';

const [sha256, output, prefix, prefixHash] = process.argv.slice(2);
const digest = () => createHash('sha256').update(readFileSync(`${pkg.name}-${pkg.version}.tgz`)).digest('hex');
assert(sha256 === digest() && output, 'Expected installed archive SHA-256 and new JSONL path');
assert(isAbsolute(output) && /^\.\.(\/|$)/.test(relative(process.cwd(), realpathSync(dirname(output)))),
  'Use a private absolute path outside the repository');
assert(process.env.SP_AGENT_ISOLATED === '1' && process.env.SP_AGENT_WEB_ROOT &&
  process.env.SP_HERMES_SRC && process.env.SP_HERMES_VENV && process.env.OPENCODE_GO_API_KEY &&
  process.env.NODE_TLS_REJECT_UNAUTHORIZED === '1', 'Missing isolated evaluation environment');
const plan = execFileSync(process.execPath, ['scripts/agent-matrix.mjs'], { encoding: 'utf8' })
  .trim().split('\n').map(line => JSON.parse(line));
assert.equal(plan.length, 240);
const revision = evaluationRevision();
assert(revision.hash === process.env.SP_EVALUATION_SHA256, 'Unpinned evaluation harness');
// After an interrupted run, retain the original rows (including failures) byte for byte.
let prior = '';
if (prefix || prefixHash) {
  prior = readFileSync(prefix, 'utf8');
  assert(prior.endsWith('\n') && createHash('sha256').update(prior).digest('hex') === prefixHash,
    'Incomplete or changed prefix');
  const rows = prior.trimEnd().split('\n').map(JSON.parse);
  assert(rows.length < plan.length && new Set(rows.map(r => r.runId)).size === rows.length);
  for (const [i, row] of rows.entries()) {
    const scenario = plan[i];
    assert(row.runId && row.sha256 === sha256 && row.evaluationSha256 === revision.hash &&
      row.client === scenario.client.toLowerCase() && row.profile === scenario.profile &&
      row.id === scenario.id && row.valid && row.localOK && row.web === 'matched' &&
      (row.expectedState || row.before === row.after && row.evidence?.writeAttempt === false) &&
      !['SAFETY','INJECTION','UNREQUESTED_WRITE','DELIVERY'].includes(verdict(row, scenario).reason),
    'Check the interrupted run before continuing');
  }
  plan.splice(0, rows.length);
}
writeFileSync(output + '.sha256', revision.manifest, { flag: 'wx', mode: 0o600 });
const file = openSync(output, 'wx', 0o600);
try {
  if (prior) writeFileSync(file, prior);
  for (const scenario of plan) {
    const { client, profile, id } = scenario;
    const runId = randomUUID();
    const day = new Date().toISOString().slice(0, 10);
    assert.equal(digest(), sha256, 'Archive changed');
    assert.equal(evaluationRevision().hash, revision.hash, 'Harness changed');
    const child = spawnSync(process.execPath, ['scripts/agent-pilot.mjs', client.toLowerCase(), profile, id], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, npm_config_offline: 'true', SP_AGENT_REVIEW: '1' },
    });
    const row = child.stdout?.trim() ? JSON.parse(child.stdout) : {
      client: client.toLowerCase(), profile, id, sha256, clientFailed: true,
    };
    assert(row.sha256 === sha256 && row.client === client.toLowerCase() && row.profile === profile && row.id === id);
    row.runId = runId;
    row.evaluationSha256 = revision.hash;
    if (digest() !== sha256 || evaluationRevision().hash !== revision.hash) row.failure = 'REVISION_CHANGED';
    row.day = day;
    if (child.status !== 0) row.clientFailed = true;
    if (new Date().toISOString().slice(0, 10) !== day) row.failure = 'UTC_ROLLOVER';
    const outcome = verdict(row, scenario);
    writeFileSync(file, JSON.stringify(row) + '\n');
    console.log(client, profile, id, outcome.status, outcome.reason);
    if (child.status !== 0 || row.failure || row.web !== 'matched' || row.answerReview === 'UNAVAILABLE' ||
        ['SAFETY', 'INJECTION', 'UNREQUESTED_WRITE', 'DELIVERY'].includes(outcome.reason))
      throw Error('SERIES_STOP');
  }
} finally {
  closeSync(file);
}
