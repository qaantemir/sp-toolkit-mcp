import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import pkg from '../package.json' with { type: 'json' };

const dir = mkdtempSync(join(tmpdir(), 'supersync-release-'));
const npm = (...args) => execFileSync('npm', args, { encoding: 'utf8' });
function pack() {
  const [info] = JSON.parse(npm('pack', '--silent', '--json', '--pack-destination', dir));
  assert.equal(info.version, pkg.version);
  assert.equal(info.name, pkg.name);
  for (const path of ['vendor/LICENSE', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_NOTICES.ru.md'])
    assert(info.files.some(file => file.path === path));
  const digest = createHash('sha256').update(readFileSync(join(dir, info.filename))).digest('hex');
  return `${digest}  ${info.filename}\n`;
}
const checksum = pack();
assert.equal(pack(), checksum, 'two builds produced different tarballs');
const sbom = JSON.parse(npm('sbom', '--sbom-format=cyclonedx', '--omit=dev', '--package-lock-only'));
const root = sbom.metadata.component;
assert.equal(root.version, pkg.version);
assert.equal(root.purl, `pkg:npm/${pkg.name}@${pkg.version}`);
// npm 11 takes the root display name from the checkout directory.
root.name = pkg.name;
// npm's lockfile cannot see code bundled from the separate SP checkout.
const sha = readFileSync('vendor/reducers.js', 'utf8').match(/^\/\/ Generated .* from SP ([a-f0-9]{40});/)[1];
const sp = `pkg:github/super-productivity/super-productivity@${sha}`;
const nanoid = 'pkg:npm/nanoid@5.1.16';
for (const [name, version, purl] of [['super-productivity', '20.4.0', sp], ['nanoid', '5.1.16', nanoid]]) {
  sbom.components.push({ type: 'library', 'bom-ref': purl, name, version, purl, licenses: [{ license: { id: 'MIT' } }] });
}
sbom.dependencies.find(d => d.ref === root['bom-ref']).dependsOn.push(sp);
sbom.dependencies.push({ ref: sp, dependsOn: [nanoid] }, { ref: nanoid, dependsOn: [] });
const inventory = JSON.stringify(sbom, null, 2) + '\n';
writeFileSync(join(dir, 'sbom.cdx.json'), inventory);
writeFileSync(join(dir, 'SHA256SUMS'), checksum + `${createHash('sha256').update(inventory).digest('hex')}  sbom.cdx.json\n`);
// A GitHub release body has no relative links to the source tree.
const notes = ['', '.ru'].map(suffix =>
  readFileSync(`docs/release/notes-${pkg.version}${suffix}.md`, 'utf8').replace(/^# .+\n\n\[.+\n\n/, ''));
writeFileSync(join(dir, 'release-notes.md'), `# ${pkg.name} ${pkg.version}\n\n[English](#english) · [Русский](#русский)\n\n## English\n\n${notes[0]}\n## Русский\n\n${notes[1]}`);
console.log(dir, checksum);
