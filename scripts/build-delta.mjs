import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { build } from 'esbuild';
import * as ts from 'typescript/ast';
import { API } from 'typescript/sync';

const catalog = readFileSync('docs/en/research/operation-catalog.md', 'utf8');
const actions = [...catalog.matchAll(/^\|\[`([^`]+)`\]/gm)].map(m => m[1]);
const entities = [...new Set([...catalog.matchAll(/\|'([A-Z_]+)'\|/g)].map(m => m[1]))];
assert(actions.includes('[Task Shared] updateTask') && entities.includes('TASK'));

// Instrument only this local bundle. Keep the original conditions and DELTA throws.
using api = new API();
await build({
  entryPoints: ['scripts/delta-probe.mjs'],
  outfile: 'dist/delta-probe.mjs',
  platform: 'node', format: 'esm', bundle: true, packages: 'external',
  define: { DELTA_ACTIONS: JSON.stringify(actions), DELTA_ENTITIES: JSON.stringify(entities) },
  plugins: [{
    name: 'delta-sites',
    setup(builder) {
      builder.onLoad({ filter: /\/src\/[^/]+\.ts$/ }, ({ path }) => {
        const source = readFileSync(path, 'utf8');
        if (!source.includes("'DELTA'")) return;
        using parsed = api.createSourceFile(path, source);
        const file = parsed.sourceFile;
        const edits = [];
        function visit(node) {
          if (ts.isCallExpression(node) && ['requireValid', 'requireSlot'].includes(node.expression.getText(file))) {
            const code = node.arguments.at(-1);
            if (code && ts.isStringLiteral(code) && code.text === 'DELTA') {
              const site = `${basename(path)}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`;
              const result = /^(\w+)\.success\b/.exec(node.arguments[0].getText(file))?.[1];
              edits.push([code.getStart(file), code.end, `deltaSite('${site}', ${result ?? 'undefined'})`]);
            }
          }
          node.forEachChild(visit);
        }
        visit(file);
        if (!edits.length) return;
        let contents = source;
        for (const [start, end, value] of edits.reverse())
          contents = contents.slice(0, start) + value + contents.slice(end);
        if (basename(path) === 'client.ts') {
          const marker = 'let migratedConfig:';
          assert.equal(contents.split(marker).length, 2);
          contents = contents.replace(marker, `deltaOperation(op, payload); ${marker}`);
        }
        return { loader: 'ts', contents: `import { deltaSite, deltaOperation } from '../scripts/delta-probe.mjs';\n${contents}` };
      });
    },
  }],
});
