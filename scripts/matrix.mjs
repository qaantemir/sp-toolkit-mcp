import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { examples, writeExamples, extendedExamples } from '../test/examples.ts';

const reference = readFileSync('docs/tools-reference.md','utf8');
const registry = [...reference.matchAll(/^## (\w+)\n\n[^\n]+\n\n(read-only|read-write(?: \+ SP_ALLOW_DESTRUCTIVE_OPERATIONS=true)?) ·/gm)];
const names = Object.keys({...examples,...writeExamples,...extendedExamples});
assert.deepEqual(registry.map(m => m[1]).sort(),names.toSorted(),'Run npm run docs first');

// Freeze the audited cohort. New names require their own execution evidence.
const paths = new Map([...readFileSync('docs/research/tool-evidence.md','utf8')
  .matchAll(/^\|`(\w+)`\|(.+)$/gm)].map(([,name,row]) => [name,row.split('|')]));
assert.equal(paths.size,162);
for (const name of ['get_server_status','list_restore_points']) paths.set(name,[]);
assert.deepEqual([...paths.keys()].sort(),names.toSorted());
const set = words => new Set(words.split(/\s+/));
const clients = set('get_task get_planner sync_status list_notes create_note get_note update_note delete_note');
const exclusive = set('delete_task batch_delete_tasks archive_task delete_project delete_tag delete_recurrence delete_menu_folder');
const shared = set('reorder_boards update_task_settings');
const local = set('prepare_task rebase_prepared_task cancel_prepared_task get_pending_operations get_sync_conflicts start_timer get_active_timer cancel_timer');
const cloudWeb = set('dom edit tree flow plan timer met fold back cal hab x ws menu col T N');
const viaQuery = set('get_note get_recurrence get_archived_task get_tag_stats');
const serverOnly = set('list_devices get_server_status list_restore_points get_last_sync get_schema_version');
const roundtrip = new Set([...readFileSync('test/roundtrip.mjs','utf8')
  .matchAll(/await read\('(\w+)'/g)].map(m=>m[1]));
const contracts=set('reopen_task schedule_task unschedule_task add_time_spent create_note rename_menu_folder remove_from_backlog move_task move_note remove_deadline reschedule_task plan_for_today remove_from_today');
const recovery=set('start_timer get_active_timer cancel_timer prepare_task batch_create_tasks batch_update_tasks batch_complete_tasks batch_delete_tasks duplicate_task get_pending_operations get_sync_conflicts sync_now');
function proof(name, ref) {
  const file=ref?.match(/([\w-]+):\d+/)?.[1] ??
    (contracts.has(name)?'command-contracts':recovery.has(name)?'recovery':null);
  if (!file) return;
  readFileSync(`test/${file}.test.ts`);
  return `[${file}](../test/${file}.test.ts)`;
}
const status = ok => ok ? 'PASS' : 'BLOCKED';
const na = 'NOT APPLICABLE';
const columns = ['Инструмент','Режим','Реализация','Схема','Документация','Пример','Unit +','Unit −',
  'Права','Destructive','stdio','SDK','Compose','SP Web локально','Live Read','Live Write',
  'Очистка live','SP в облаке','OpenCode вызов','Hermes вызов','npm pack','Категория','Целостность','Холодный replay','Ограничения','Итог','Профиль live','Проверки + / −','Локальный профиль'];
const rows = registry.map(([,name,mode]) => {
  const read = mode === 'read-only';
  const protectedTool = mode.includes('SP_ALLOW');
  const internal = local.has(name);
  const profile = read ? viaQuery.has(name) ? name==='get_note'?'N':'dom' : 'Q' : paths.get(name)[3];
  const compared = name==='get_task' || (!read && !shared.has(name) &&
    profile.split(' ').some(p=>cloudWeb.has(p)));
  const remote = !read && !internal;
  const live = read || compared;
  const client = clients.has(name)?'PASS':'NOT RUN';
  const web = internal || serverOnly.has(name)?na:paths.get(name)[2]==='—' && !roundtrip.has(name)?'NOT RUN':'PASS';
  const evidence=paths.get(name);
  const checks=read ? Array(2).fill(['list_devices','get_server_status','list_restore_points'].includes(name)
    ? '[devices](../test/devices.test.ts)' : '[queries](../test/queries.test.ts)') :
    [proof(name,evidence[6]?.includes('partial')?undefined:evidence[6]),proof(name,evidence[7])];
  assert.ok(checks.every(Boolean),name);
  const restricted = exclusive.has(name) || shared.has(name) || web==='NOT RUN';
  const cells = [
    `[\`${name}\`](tools-reference.md#${name})`,
    read?'RO':exclusive.has(name)?'RW + D + X':protectedTool?'RW + D':'RW',
    'PASS','PASS','PASS','PASS',...checks.map(status),'PASS',protectedTool?'PASS':na,
    'PASS','PASS','PASS',web,
    read?status(live):na,remote?status(live):na,remote?status(live):na,
    internal || serverOnly.has(name)?na:read && !compared?'NOT RUN':status(compared),
    client,client,'PASS',
  ];
  const category = internal?'Локальные':serverOnly.has(name)?'Сервер':name.match(/(?:^|_)(recurrence|occurrence|habit|project|tag|note|task|timer|worklog|metric|section|board|planner|archive|menu|sync|attachment)s?(?:_|$)/)?.[1] ?? 'Состояние';
  const limit = exclusive.has(name)?'[Один автор](architecture.md)':internal?'Локальная БД':
    ['reorder_boards','update_task_settings'].includes(name)?'Общие данные':
    '[Границы](features.md)';
  cells.push(category,'PASS',internal||serverOnly.has(name)?na:'PASS',limit);
  cells.push(restricted?'RESTRICTED':'SUPPORTED',profile,checks.join(' / '),
    roundtrip.has(name)?'[roundtrip](../test/roundtrip.mjs)':evidence[2]);
  assert.equal(cells.length,columns.length);
  return `| ${cells.join(' | ')} |`;
});
writeFileSync('docs/tool-matrix.md',`# Готовность ${names.length} инструментов · ${Object.keys(examples).length} по умолчанию + ${names.length-Object.keys(examples).length} в read-write

Каталог 1.0.0: ${rows.filter(r=>r.includes('| SUPPORTED |')).length} SUPPORTED,
${rows.filter(r=>r.includes('| RESTRICTED |')).length} RESTRICTED. [Границы облачной проверки RC](live.md#кандидат-100-rc1-cd684502).
SUPPORTED — проверенный контракт в границах [функций](features.md), RESTRICTED —
нужен X, либо общая конфигурация проверена только локально, либо чтение без отдельной
локальной Web-сверки. Это не решение о выпуске. EXPERIMENTAL и UNSUPPORTED в реестре нет.
NOT RUN — индивидуальный вызов или сравнение не проведены. Сводка накопленных свидетельств alpha.3; результаты запуска
ведутся [по исходным сценариям](e2e-acceptance-matrix.md). PASS — подтверждён конкретный сценарий, FAIL — неустранённый отказ,
BLOCKED — недостаточно свидетельств, NOT APPLICABLE — критерий неприменим.
RO — по умолчанию, RW — read-write, D — отдельное разрешение, X — исключительный
автор для отправки. [Проверки прав](../test/permissions.test.ts), [гонки и повтор](../test/races.ts).

- [Карта вызовов и обозначения](research/tool-evidence.md) фиксирует исходные 162 имени.
  Её дополняют [контракты](../test/command-contracts.test.ts), [восстановление](../test/recovery.test.ts),
  [диагностика](../test/devices.test.ts) и [запросы на seq 29 и 33](../test/roundtrip.mjs).
  Unit включает доменные функции и HTTP-стенд. Схема и пример проверены генератором справочника.
- [Compose](../test/lab.test.ts) — вызов через соответствующий транспорт с контролем ответа.
  Web — вызов в сценарии со сверкой затронутого состояния, не независимый пересчёт каждого поля.
  Целостность — проверка бизнес-результата в Compose. Для расширенных команд
  сравниваются состояния двух читателей после проверяемых переходов семи групп
  (повторная сборка против инкрементальной, без числовых modified). Перезапуск после удаления
  объектов не доказывает отдельный холодный replay промежуточного состояния каждого инструмента.
  Связи, конфликты, холодный replay и направления — [критерии E2E](e2e-acceptance-matrix.md).
- [Журнал](implementation-progress.md): Q — чтение на очищенной базе, N — цикл заметки,
  dom — тег, архив и повтор. Для локальных операций нет самостоятельной записи в облако.
  У серверной диагностики нет аналога в NgRx. Сверка в облачном SP оценивается отдельно.
- [OpenCode и Hermes](clients.md): только вызовы, без переноса результатов discovery.
  [Проверка пакета](../scripts/package.mjs): [установка 1.0.0](readiness-report.md), 12 проверок Compose и 4 клиентских.
  Все чтения повторены после rebuild; базовые циклы задач и заметок также сверены с холодным replay.
  У двух общих операций BLOCKED означает запрет менять чужие данные; нет и этапа очистки.

| ${columns.join(' | ')} |
|${columns.map(()=>'---').join('|')}|
${rows.join('\n')}
`);
