import * as ts from 'typescript/ast';
import { API } from 'typescript/sync';
import { readFileSync, globSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const root = process.argv[2];
const sha = '6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8';
if (execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim() !== sha)
  throw Error('Wrong upstream revision');
const link = `https://github.com/super-productivity/super-productivity/blob/${sha}/`;
const files = globSync('src/app/**/*.ts', { cwd: root })
  .filter((f) => !f.endsWith('.spec.ts'))
  .sort()
  .map((f) => [f, readFileSync(`${root}/${f}`, 'utf8')]);
const ops = { Create: 'CRT', Update: 'UPD', Delete: 'DEL', Move: 'MOV', Batch: 'BATCH' };
const state = [
  'state',
  'archive',
  'attachments',
  'backlog',
  'boards',
  'context-order',
  'habits',
  'hierarchy',
  'integrations',
  'keyboard-order',
  'menu',
  'metrics',
  'ordering',
  'planning',
  'planner-transfer',
  'project-batch',
  'projects',
  'recurrence',
  'repeat-bulk',
  'sections',
  'sessions',
  'settings',
  'short-syntax',
  'tags',
  'task-bulk',
  'today',
  'undo',
]
  .map((name) => readFileSync(`src/${name}.ts`, 'utf8'))
  .join('\n');
const ru = process.argv.includes('--ru');
console.log(ru ? `# Сохраняемые действия · ${sha}

[English](../../en/research/operation-catalog.md) · [Документация](../README.md)

Статический индекс явных isPersistent:true в *.actions.ts. Вход creator ≠ сериализованный payload.
Кандидаты обработчиков найдены по имени (R — reducer, M — meta, E — effect), не доказывают выполнение.
«Частично» означает наличие литерала actionType в [replay](../../../src/state.ts) или подключённых доменных модулях.
Остальные события блокируют чтение. Наличие литерала не доказывает полное покрытие вариаций.
Оболочка: actionPayload и пустой entityChanges; для времени допустима одна совпадающая дельта TASK или TIME_TRACKING.
Тесты: [reducers](../../../test/queries.test.ts), [SP → MCP](../../../scripts/browser.mjs).
Исходящие команды и результаты live: [матрица](../features.md), [справочник](../tools-reference.md).
Минимальная проверка каждой строки: проиграть на официальном клиенте и сравнить все затронутые
срезы, повтор, конфликт двух клиентов и перезапуск. Для MOV проверять порядок и членство,
DEL — каскады, CRT — ссылки, UPD — очистку полей, BATCH — атомарность.

|actionType / код|entity|op|вход|кандидаты|replay|
|---|---|---|---|---|---|` : `# Persistent actions · ${sha}

[Русский](../../ru/research/operation-catalog.md) · [Documentation](../README.md)

Static index of explicit isPersistent:true declarations in *.actions.ts. Creator input is not the serialized payload.
Names identify potential handlers (R = reducer, M = meta-reducer, E = effect), not proof of execution.
“Partial” means [replay](../../../src/state.ts) or an included domain module contains the actionType literal.
Other events block reads. A literal does not establish support for all variants.
Envelope: actionPayload and empty entityChanges. For time tracking one matching TASK or TIME_TRACKING delta is allowed.
Tests: [reducers](../../../test/queries.test.ts), [SP → MCP](../../../scripts/browser.mjs).
Outgoing commands and live results: [matrix](../features.md), [reference](../tools-reference.md).
Minimum check for each row: replay in the official client, compare all affected slices,
test retry, conflict between two clients and restart. For MOV check order and membership;
for DEL check cascades, CRT links, UPD field clearing and BATCH atomicity.

|actionType / source|entity|op|input|candidate handlers|replay|
|---|---|---|---|---|---|`);
using api = new API();
for (const [file, text] of files.filter(([f]) => f.endsWith('.actions.ts'))) {
  using parsed = api.createSourceFile(file, text);
  const tree = parsed.sourceFile;
  function visit(node) {
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText() === 'isPersistent' &&
      node.initializer.kind === ts.SyntaxKind.TrueKeyword
    ) {
      const meta = node.parent.getText();
      const creator = ts.findAncestor(node, ts.isArrowFunction);
      const call = ts.findAncestor(
        node,
        (n) =>
          ts.isCallExpression(n) &&
          ['createAction', 'createActionGroup'].includes(n.expression.getText()),
      );
      const group = call?.expression.getText() === 'createActionGroup';
      const name = group
        ? creator.parent.name.getText().replaceAll("'", '')
        : ts.findAncestor(node, ts.isVariableDeclaration)?.name.getText();
      const literal = call?.arguments[0];
      const member = literal && ts.isPropertyAccessExpression(literal)
        ? tree.statements.find(s=>ts.isEnumDeclaration(s) && s.name.text===literal.expression.getText())
          ?.members.find(m=>m.name.text===literal.name.text)
        : undefined;
      const action = group
        ? `[${text.match(/source: '([^']+)'/)[1]}] ${name}`
        : (literal?.text ?? member?.initializer?.text ?? name);
      const entity = meta.match(/entityType:\s*([^,\n]+)/)?.[1] ?? '?';
      const op = ops[meta.match(/opType: OpType\.(\w+)/)?.[1]] ?? '?';
      const input =
        creator?.parameters
          .map((p) => p.getText())
          .join(', ')
          .replace(/\s+/g, ' ')
          .replaceAll('|', '\\|') ?? '?';
      const line = tree.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      const refs = files
        .filter(
          ([f, s]) => /(reducer|effect).*\.ts$/.test(f) && new RegExp(`\\b${name}\\b`).test(s),
        )
        .map(
          ([f]) => `[${f.includes('effect') ? 'E' : f.includes('meta') ? 'M' : 'R'}](${link}${f})`,
        );
      const supported = state.includes(`'${action}'`) || state.includes(`"${action}"`);
      const coverage = supported ? (ru ? 'Частично' : 'Partial') : (ru ? 'Нет' : 'No');
      console.log(
        `|[\`${action}\`](${link}${file}#L${line})|${entity}|${op}|\`${input}\`|${refs.join(' ')}|${coverage}|`,
      );
    }
    node.forEachChild(visit);
  }
  visit(tree);
}
