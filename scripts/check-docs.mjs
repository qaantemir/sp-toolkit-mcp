import assert from 'node:assert/strict';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

const pages = new Map();
for (const name of ['README', 'AGENTS', 'CHANGELOG', 'CODE_OF_CONDUCT', 'CONTRIBUTING', 'GLOSSARY', 'SECURITY', 'SUPPORT', 'THIRD_PARTY_NOTICES']) {
  for (const suffix of ['.md', '.ru.md']) pages.set(name + suffix, readFileSync(name + suffix, 'utf8'));
}
for (const file of globSync('docs/**/*.md')) pages.set(file, readFileSync(file, 'utf8'));

const tools = JSON.parse(readFileSync('docs/release/tools.json', 'utf8'));
const count = tools.length;
const descriptions = JSON.parse(readFileSync('docs/release/descriptions-1.2.json', 'utf8'));
Object.assign(descriptions, JSON.parse(readFileSync('docs/release/descriptions-1.3.json', 'utf8')));
const reference = new Map([...pages.get('docs/en/tools-reference.md').matchAll(/^## (\w+)\n\n([^\n]+)/gm)]
  .map(([,name,text]) => [name,text]));
for (const tool of tools)
  assert.equal(reference.get(tool.name), descriptions[tool.name] ?? tool.description, `${tool.name}: public description`);
const {version} = JSON.parse(readFileSync('package.json', 'utf8'));
for (const lang of ['en', 'ru']) {
  const dir = `docs/${lang}`;
  const suffix = lang === 'ru' ? '.ru.md' : '.md';
  const matrix = pages.get(`${dir}/tool-matrix.md`);
  const rows = [...matrix.matchAll(/^\| \[`(\w+)`\]\(tools-reference\.md#\1\) \| ([^|]+) \|/gm)];
  const modes = new Map(rows.map(([,name,mode]) => [name,mode]));
  assert.equal(rows.length, count, `${lang}: matrix row count`);
  for (const tool of tools) {
    const mode = tool.access === 'read-only' ? 'RO' : tool.access === 'read-write' ? 'RW'
      : tool.description.includes('Requires SP_EXCLUSIVE_WRITER') ? 'RW + D + X' : 'RW + D';
    assert.equal(modes.get(tool.name), mode, `${lang}: ${tool.name} access or anchor`);
  }
  // During prerelease development the public install instructions still target stable.
  if (version.includes('-')) continue;
  for (const file of [`README${suffix}`, `${dir}/clients.md`]) {
    const pins = [...pages.get(file).matchAll(/sp-toolkit-mcp@([^"\s]+)/g)];
    assert(pins.length, `Missing package pin in ${file}`);
    for (const [,pin] of pins) assert.equal(pin, version, file);
    for (const [,archive,tag] of pages.get(file).matchAll(/sp-toolkit-mcp-([\d.]+)\.tgz|releases\/(?:tag|download)\/v([\d.]+)/g))
      assert.equal(archive ?? tag, version, file);
  }
  assert(pages.get(`CHANGELOG${suffix}`).startsWith(`# ${version}\n`), `${lang}: changelog version`);
  assert(pages.get(`${dir}/README.md`).split('\n## ')[0].includes(`](release/notes-${version}.md)`), `${lang}: current release link`);
  assert(pages.get(`${dir}/release/notes-${version}.md`)?.startsWith(`# SP Toolkit MCP ${version}\n`), `${lang}: release notes`);
  for (const file of ['roadmap.md', 'tool-matrix.md', 'architecture.md'])
    assert(pages.get(`${dir}/${file}`).split('\n').slice(0, 6).join('\n').includes(version), `${lang}: ${file} version`);
}
for (const file of ['README.md', 'README.ru.md']) {
  assert(pages.get(file).includes(`[![Tools: ${count}](https://img.shields.io/badge/Tools-${count}-blue)]`),
    `Update the Tools badge in ${file} to ${count}`);
}

const headings = new Map();
for (const [file, text] of pages) {
  const slugs = [...text.matchAll(/^#+ (.+)$/gm)].map(([, title]) =>
    title.toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, '').replaceAll(' ', '-'));
  headings.set(file, new Set(slugs));
}

for (const [file, text] of pages) {
  const root = dirname(file) === '.';
  const ru = root ? file.endsWith('.ru.md') : file.startsWith('docs/ru/');
  const lang = ru ? 'ru' : 'en';
  const other = root
    ? file.replace(/(?:\.ru)?\.md$/, ru ? '.md' : '.ru.md')
    : file.replace(`docs/${lang}/`, ru ? 'docs/en/' : 'docs/ru/');
  assert(file !== other && (root || !file.endsWith('.ru.md')), `Unexpected documentation path: ${file}`);
  assert(pages.has(other), `Missing translation: ${other}`);
  const toggle = `[${ru ? 'English' : 'Русский'}](${relative(dirname(file), other)})`;
  assert(text.includes(toggle), `Missing language link in ${file}: ${toggle}`);
  const index = `docs/${lang}/README.md`;
  if (file !== index) {
    assert(pages.get(index).includes(`](${relative(dirname(index), file)})`), `Missing ${file} in ${index}`);
  }
  const prose = text.replace(/```[^]*?```/g, '');
  for (const [, href] of prose.matchAll(/(?:\]\(|^\[[^\]]+\]: +)([^\s)]+)/gm)) {
    if (/^[a-z]+:/i.test(href)) continue;
    const [path, anchor] = href.split('#');
    const target = path ? join(dirname(file), path) : file;
    const message = `${file} → ${href}`;
    assert(existsSync(target), `Broken link: ${message}`);
    if (target.endsWith('.md')) {
      assert(pages.has(target), `Unknown document: ${message}`);
      if (anchor) assert(headings.get(target).has(anchor), `Broken heading: ${message}`);
    }
  }
}
console.log(`Checked ${pages.size / 2} English/Russian documentation pairs.`);
