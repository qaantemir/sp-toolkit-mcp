import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { openReader } from './mcp.mjs';
import { examples, writeExamples, extendedExamples } from '../test/examples.ts';

const [pack] = JSON.parse(execFileSync('npm', ['pack', '--json', '--silent'], { encoding: 'utf8' }));
assert.deepEqual(pack.files.map((f) => f.path).sort(), [
  'LICENSE',
  'README.md',
  'README.ru.md',
  'THIRD_PARTY_NOTICES.md',
  'THIRD_PARTY_NOTICES.ru.md',
  'dist/core.js',
  'dist/poc.js',
  'dist/server.js',
  'package.json',
  'vendor/LICENSE',
]);
const dir = mkdtempSync(resolve(tmpdir(), 'sp-pack-'));
execFileSync(
  'npm',
  ['install', '--prefix', dir, '--ignore-scripts', '--no-audit', '--no-fund', resolve(pack.filename)],
  { stdio: 'inherit' },
);
const entry = resolve(dir, 'node_modules/.bin/sp-toolkit-mcp');
assert.ok(readFileSync(entry, 'utf8').startsWith('#!/usr/bin/env node'));
for (const {path} of pack.files) {
  const contents=readFileSync(resolve(dir,'node_modules/sp-toolkit-mcp',path));
  assert.ok(contents.equals(readFileSync(path)),path);
  assert.ok(!/-----BEGIN (?:RSA |EC )?PRIVATE KEY-----|eyJ[\w-]{20,}\.[\w-]{16,}\.[\w-]{16,}/.test(contents.toString()),path);
}
const writes={...writeExamples,...extendedExamples};
const protectedNames=new Set([...readFileSync('docs/en/tools-reference.md','utf8')
  .matchAll(/^## (\w+)\n\n[^\n]+\n\nread-write \+ SP_ALLOW_DESTRUCTIVE_OPERATIONS=true/gm)].map(m=>m[1]));
assert.equal(protectedNames.size,22);
for (const [write,destructive,exclusive,count] of [[false,false,false,52],[true,false,false,142],
  [true,true,false,164],[true,true,true,164]]) {
  const client=await openReader('http://127.0.0.1:19876',randomUUID(),randomUUID(),entry,
    write?randomUUID():'',destructive,exclusive);
  try {
    const {tools}=await client.listTools();
    const expected=Object.keys(examples);
    for (const [name,args] of Object.entries(writes)) {
      if (write && (destructive || !protectedNames.has(name))) expected.push(name);
      else {
        const denied=await client.callTool({name,arguments:args});
        assert.equal(denied.structuredContent?.error?.code,write?'FORBIDDEN':'UNKNOWN_TOOL',name);
      }
    }
    assert.equal(tools.length,count);
    assert.deepEqual(tools.map(t=>t.name).sort(),expected.sort());
    if (!write) assert.ok(tools.every(t=>t.annotations?.readOnlyHint));
    console.info('INSTALLED_REGISTRY',count,exclusive);
  } finally {await client.close()}
}
console.info(pack.filename,createHash('sha256').update(readFileSync(pack.filename)).digest('hex'));
if (process.env.RUN_SP_LAB === '1') {
  const suites = ['test/lab.test.ts'];
  if (process.env.RUN_SP_CLIENTS === '1') suites.push('test/clients.test.ts');
  execFileSync(resolve('node_modules/.bin/vitest'), ['run', '--maxWorkers=1', ...suites], {
    env: { ...process.env, SP_LAB_ENTRY: entry },
    stdio: 'inherit',
  });
}
