import { createServer } from 'node:http';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import pkg from '../package.json' with { type: 'json' };
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const spec = `${pkg.name}@${pkg.version}`;
const tarball = readFileSync(`${pkg.name}-${pkg.version}.tgz`);
const integrity = `sha512-${createHash('sha512').update(tarball).digest('base64')}`;
let downloaded = false;
const server = createServer((req, res) => {
  if (req.method !== 'GET') return res.writeHead(405).end();
  if (req.url === '/package.tgz') {
    downloaded = true;
    return res.end(tarball);
  }
  if (req.url === `/${pkg.name}`) {
    const dist = { tarball: `${registry}/package.tgz`, integrity };
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify({
      name: pkg.name, 'dist-tags': { latest: pkg.version },
      versions: { [pkg.version]: { ...pkg, dist } },
    }));
  }
  // Only dependencies resolve from the public registry.
  res.writeHead(302, { location: `https://registry.npmjs.org${req.url}` }).end();
});
const cwd = mkdtempSync(join(tmpdir(), 'registry-'));
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const registry = `http://127.0.0.1:${server.address().port}`;
try {
  const { stdout } = await promisify(execFile)('npm', [
    'exec', '--yes', '--ignore-scripts', '--no-audit', '--strict-ssl',
    `--registry=${registry}`, `--package=${spec}`, '--', pkg.name, '--version',
  ], {
    cwd, timeout: 120000,
    env: { PATH: process.env.PATH, HOME: cwd, NODE_TLS_REJECT_UNAUTHORIZED: '1' },
  });
  assert(downloaded);
  assert.equal(stdout.trim(), pkg.version);
  console.log('LOCAL_REGISTRY_OK', spec);

  downloaded = false;
  const url = `${registry}/package.tgz`;
  const home = mkdtempSync(join(cwd, 'asset-'));
  const client = new Client({ name: 'asset-install', version: '1' });
  try {
    await client.connect(new StdioClientTransport({
      cwd: home, command: 'npx',
      args: ['--yes', '--ignore-scripts', `--package=${url}`, '--', pkg.name],
      env: {
        HOME: home, PATH: process.env.PATH, NODE_TLS_REJECT_UNAUTHORIZED: '1',
        SP_SYNC_URL: 'https://synthetic.invalid', SP_SYNC_TOKEN: randomUUID(),
        SP_ENCRYPTION_PASSWORD: randomUUID(),
      },
    }));
    assert(downloaded);
    assert.equal(client.getServerVersion().version, pkg.version);
    const { tools } = await client.listTools();
    assert.equal(tools.length, 52);
    assert(tools.every(tool => tool.annotations.readOnlyHint));
    const denied = await client.callTool({ name: 'create_task', arguments: {} });
    assert.equal(denied.structuredContent.error.code, 'UNKNOWN_TOOL');
    console.log('HTTP_ASSET_STDIO_OK', tools.length);
  } finally { await client.close(); }
} finally {
  server.close();
  rmSync(cwd, { recursive: true, force: true });
}
