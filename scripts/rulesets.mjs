import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const args = process.argv.slice(2);
const apply = args.length === 1 && args[0] === '--apply';
assert(apply || !args.length, 'Usage: npm run rulesets [-- --apply]');
const repo = 'qaantemir/sp-toolkit-mcp';
function api(path, method = 'GET', body) {
  const command = ['api', '--hostname', 'github.com', '--method', method, `repos/${repo}/rulesets${path}`];
  if (body) command.push('--input', '-');
  return JSON.parse(execFileSync('gh', command, { input: JSON.stringify(body), encoding: 'utf8' }));
}

const remote = api('?includes_parents=false&per_page=100');
assert(remote.length < 100, 'Incomplete ruleset list');
for (const file of ['main', 'release-tags']) {
  const desired = JSON.parse(readFileSync(`.github/rulesets/${file}.json`, 'utf8'));
  const matches = remote.filter(r => r.name === desired.name);
  assert(matches.length <= 1, `Ambiguous ruleset: ${desired.name}`);
  const current = matches.length ? api(`/${matches[0].id}`) : null;
  const select = data => Object.fromEntries(Object.keys(desired).map(key => [key, data[key]]));
  if (current) {
    assert(current.source === repo && current.target === desired.target && current.bypass_actors,
      'Check repository, target and administrator permissions');
    if (isDeepStrictEqual(select(current), desired)) {
      console.log(`${desired.name}: in sync`);
      continue;
    }
  }
  console.log(`${desired.name}: ${current ? 'update' : 'create'}`);
  if (!apply) {
    console.log(JSON.stringify({ current: current && select(current), desired }, null, 2));
    process.exitCode = 1;
    continue;
  }
  const saved = current ? api(`/${current.id}`, 'PUT', desired) : api('', 'POST', desired);
  assert.deepEqual(select(api(`/${saved.id}`)), desired);
}
