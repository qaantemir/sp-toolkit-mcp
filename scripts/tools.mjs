import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const dir = mkdtempSync(resolve('node_modules/.sp-docs-'));
await build({
  entryPoints: [
    'src/queries.ts',
    'src/commands.ts',
    'src/flows.ts',
    'src/diagnostics.ts',
    'test/examples.ts',
  ],
  bundle: true,
  outdir: dir,
  outbase: '.',
  format: 'esm',
  platform: 'node',
  packages: 'external',
  outExtension: { '.js': '.mjs' },
});
const { queries } = await import(pathToFileURL(dir + '/src/queries.mjs'));
Object.assign(queries, (await import(pathToFileURL(dir + '/src/diagnostics.mjs'))).diagnostics);
const { examples, writeExamples, extendedExamples } = await import(
  pathToFileURL(dir + '/test/examples.mjs')
);
Object.assign(writeExamples, extendedExamples);
const { commands } = await import(pathToFileURL(dir + '/src/commands.mjs'));
const { flows } = await import(pathToFileURL(dir + '/src/flows.mjs'));
Object.assign(commands, flows);
assert.deepEqual(Object.keys(commands).sort(), Object.keys(writeExamples).sort());
assert.deepEqual(Object.keys(queries).sort(), Object.keys(examples).sort());
const lines = [
  `# Инструменты stdio · ${Object.keys(queries).length} по умолчанию + ${Object.keys(commands).length} в режиме read-write

Создано \`npm run docs\` из [реестра](../src/queries.ts) и [примеров](../test/examples.ts).
По умолчанию доступны только запросы. Запись требует read-write и SP_CLIENT_ID.
Для команд с отдельным разрешением задайте SP_ALLOW_DESTRUCTIVE_OPERATIONS=true.
Удаление задач (включая пакет), тегов, проектов, папок меню, правил повтора и архивация задач требуют остановить
остальных авторов и задать SP_EXCLUSIVE_WRITER=true (кроме dryRun). Это проверяется
также при повторной отправке из очереди; EXCLUSIVE_REQUIRED означает отказ до POST.
Для семи каскадов сначала передайте dryRun:true, проверьте affectedIds и получите
явное подтверждение пользователя. В том же процессе повторите точные параметры
без dryRun с полученным confirmationId в течение 120 с. Новый план заменяет старый.
При CONFIRMATION_REQUIRED заново проверьте состояние и сформируйте новый план.
Сервер не блокирует других авторов. Перед изменением взять expectedSeq из sync_status.
complete_task может дополнительно обновить правило или создать наступивший повтор; эти шаги не атомарны.
Обычная одиночная команда отправляет одну операцию;
результат data = {id,operationId,status:"confirmed"}. CONFLICT или UNCONFIRMED:
перечитать состояние, не повторять вслепую. REJECTED — отказ сервера.
Для родителя можно менять текст и приоритет; оценка времени задаётся на листьях.
Для связанных issue и правил повтора действуют [отдельные ограничения](features.md).
При APPLIED_REFRESH операция уже принята, нужен новый pull. При APPLIED_OUTBOX
доставка подтверждена, очистка локального слота не подтверждена: проверить очередь,
не повторять создание. У generate_occurrence
ответ содержит id, ruleId, date, count, createdTaskIds и operationIds. Preview не
записывает данные, partial перечисляет только подтверждённые операции и созданные задачи.
Конфликт часов, разрыв или неизвестная операция блокируют результат.
Ответ: structuredContent и тот же JSON в text, \`{seq,checkedAt,data}\`.
Для списка data = \`{items,total,offset}\`; календарные списки дополнительно возвращают today.
Одиночный объект — только разрешённые поля, время в ms. Вход — строгий объект:
звёздочка означает обязательность, неизвестные поля запрещены. Периоды включают обе даты.
Ошибка: isError и \`{error:{code},lastAcceptedSeq}\`, без устаревших данных.
При [CASCADE_CONFLICT](security.md#гонка-удаления) error содержит serverSeq
каскада и при совпадении с локальной очередью — operationId. Не повторять операцию.
INVALID_PARAMS — проверить схему, NOT_FOUND — ID, MISSING_SLICE / MISSING_TIME —
неполный снимок, RESULT_LIMIT — уменьшить выборку. Прочие коды: [README](../README.md).
Примеры относятся к тестовому снимку, замените ID на собственные тестовые.`,
];
function describe(p) {
  const choices = p.anyOf ?? p.oneOf;
  const bounds = ['minimum','exclusiveMinimum','maximum','exclusiveMaximum','minItems','maxItems','minLength','maxLength','default']
    .filter(x=>x in p).map(x=>`${x}=${p[x]}`).join(', ');
  const type = choices ? choices.map(describe).join(' | ')
    : 'const' in p ? JSON.stringify(p.const)
    : p.enum ? p.enum.map(v=>JSON.stringify(v)).join(' | ')
    : p.items ? `array<${describe(p.items)}>`
    : p.properties ? `{${Object.entries(p.properties).map(([k,v])=>`${k}${p.required?.includes(k)?'':'?'}: ${describe(v)}`).join('; ')}}`
    : p.format ?? p.type;
  assert.ok(type, 'Unknown parameter type');
  return [type,bounds].filter(Boolean).join(' ');
}
for (const [name, q] of Object.entries({ ...queries, ...commands })) {
  const example = examples[name] ?? writeExamples[name];
  if (q.parse) q.parse(example);
  else q.schema.parse(example);
  const args = Object.entries(q.inputSchema.properties).map(([k, p]) => {
    return `\`${k}\`${q.inputSchema.required?.includes(k) ? '*' : ''}: \`${describe(p)}\``;
  });
  lines.push(
    `## ${name}\n\n${q.description}\n\n${q.parse ? 'read-only' : q.destructive ? 'read-write + SP_ALLOW_DESTRUCTIVE_OPERATIONS=true' : 'read-write'} · ${args.join('; ') || 'Без параметров.'}\n\n\`${JSON.stringify(example)}\``,
  );
}
const file = 'docs/tools-reference.md';
const content = lines.join('\n\n') + '\n';
if (process.argv.includes('--check')) assert.equal(readFileSync(file, 'utf8'), content);
else writeFileSync(file, content);
