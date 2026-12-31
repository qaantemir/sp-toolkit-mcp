import assert from 'node:assert/strict';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';

const pages = new Map();
for (const name of ['README', 'AGENTS', 'CHANGELOG', 'CODE_OF_CONDUCT', 'CONTRIBUTING', 'SECURITY', 'SUPPORT', 'THIRD_PARTY_NOTICES']) {
  for (const suffix of ['.md', '.ru.md']) pages.set(name + suffix, readFileSync(name + suffix, 'utf8'));
}
for (const file of globSync('docs/**/*.md')) pages.set(file, readFileSync(file, 'utf8'));

const headings = new Map();
for (const [file, text] of pages) {
  const slugs = [...text.matchAll(/^#+ (.+)$/gm)].map(([, title]) =>
    title.toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, '').replaceAll(' ', '-'));
  headings.set(file, new Set(slugs));
}

for (const [file, text] of pages) {
  const ru = file.endsWith('.ru.md');
  const other = ru ? file.replace(/\.ru\.md$/, '.md') : file.replace(/\.md$/, '.ru.md');
  assert(pages.has(other), `Missing translation: ${other}`);
  const toggle = `[${ru ? 'English' : 'Русский'}](${basename(other)})`;
  assert(text.includes(toggle), `Missing language link in ${file}: ${toggle}`);
  const index = ru ? 'docs/README.ru.md' : 'docs/README.md';
  if (file !== index) {
    assert(pages.get(index).includes(`](${relative('docs', file)})`), `Missing ${file} in ${index}`);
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
