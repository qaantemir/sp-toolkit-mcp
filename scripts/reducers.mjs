import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';

const root = resolve(process.argv[2]);
const sha = '6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8';
if (execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim() !== sha)
  throw Error('Wrong upstream revision');
const app = root + '/src/app';
const threshold = readFileSync(app + '/features/archive/archive.service.ts', 'utf8').match(
  /export const ARCHIVE_TASK_YOUNG_TO_OLD_THRESHOLD = ([0-9 *]+);/,
);
if (!threshold) throw Error('Unknown archive threshold');
const registry = readFileSync(app + '/root-store/meta/meta-reducer-registry.ts', 'utf8');
const meta = [
  ...registry.matchAll(/import { (\w+) } from '\.\/(task-shared-meta-reducers\/[^']+)'/g),
]
  .filter(([, name]) =>
    [
      'taskSharedCrudMetaReducer',
      'taskSharedDeadlineMetaReducer',
      'taskSharedSchedulingMetaReducer',
      'plannerSharedMetaReducer',
      'projectSharedMetaReducer',
      'sectionSharedMetaReducer',
      'taskBatchUpdateMetaReducer',
      'shortSyntaxSharedMetaReducer',
      'lwwUpdateMetaReducer',
    ].includes(name),
  )
  .sort((a, b) => registry.indexOf(`\n  ${a[1]},`) - registry.indexOf(`\n  ${b[1]},`));
if (meta.length !== 9) throw Error('Registry changed');
const features = {
  tasks: 'tasks/store/task',
  projects: 'project/store/project',
  tag: 'tag/store/tag',
  planner: 'planner/store/planner',
  note: 'note/store/note',
  simpleCounter: 'simple-counter/store/simple-counter',
  menuTree: 'menu-tree/store/menu-tree',
  section: 'section/store/section',
  boards: 'boards/store/boards',
  timeTracking: 'time-tracking/store/time-tracking',
  metric: 'metric/store/metric',
  globalConfig: 'config/store/global-config',
  issueProvider: 'issue/store/issue-provider',
  pluginMetadata: '../plugins/store/plugin-metadata',
  pluginUserData: '../plugins/store/plugin-user-data',
  taskRepeatCfg: 'task-repeat-cfg/store/task-repeat-cfg',
};
const source = `
import '@angular/compiler';
export {migrateState,migrateOperation} from '../../packages/shared-schema/src/migrate';
export {convertOpToAction} from './op-log/apply/operation-converter.util';
export const ARCHIVE_TASK_YOUNG_TO_OLD_THRESHOLD = ${threshold[1]};
export {sortTimeTrackingAndTasksFromArchiveYoungToOld} from './features/archive/util/sort-data-to-flush';
export {DEFAULT_TAG} from './features/tag/tag.const';
export {DEFAULT_TASK} from './features/tasks/task.model';
export {reCalcTimesForParentIfParent} from './features/tasks/store/task.reducer.util';
export {getTaskPriority} from './features/tasks/task-priority.const';
export {roundDurationVanilla} from './util/round-duration';
export {DEFAULT_TASK_REPEAT_CFG,TASK_REPEAT_WEEKDAY_MAP} from './features/task-repeat-cfg/task-repeat-cfg.model';
export {getRepeatInstanceDay,getRepeatableTaskIdDay,getRepeatableTaskId,getRepeatableSubTaskId} from './features/task-repeat-cfg/get-repeatable-task-id.util';
export {getRepeatDueWithTime} from './features/task-repeat-cfg/store/get-repeat-due-with-time.util';
export {getRepeatDeadlineDay} from './features/task-repeat-cfg/store/get-repeat-deadline-day.util';
export {remindOptionToMilliseconds} from './features/tasks/util/remind-option-to-milliseconds';
export {getNextRepeatOccurrence} from './features/task-repeat-cfg/store/get-next-repeat-occurrence.util';
export {getEffectiveLastTaskCreationDay} from './features/task-repeat-cfg/store/get-effective-last-task-creation-day.util';
export {getNewestPossibleDueDate} from './features/task-repeat-cfg/store/get-newest-possible-due-date.util';
export {DEFAULT_PROJECT} from './features/project/project.const';
export {EMPTY_SIMPLE_COUNTER} from './features/simple-counter/simple-counter.const';
export {getStartOfNextDayDiffMs} from './util/start-of-next-day.util';
export {getDbDateStr,getDbDateStrWithOffset} from './util/get-db-date-str';
export {getLogicalTodayStartMs,isTaskOverdueByThreshold} from './features/tasks/util/is-task-overdue';
export {getSimpleCounterStreakDuration} from './features/simple-counter/get-simple-counter-streak-duration';
${meta.map(([, name, path]) => `import {${name}} from './root-store/meta/${path}';`).join('\n')}
${Object.entries(features)
  .map(
    ([key, path]) =>
      `import {${path
        .split('/')
        .pop()
        .replace(/-([a-z])/g, (_, c) =>
          c.toUpperCase(),
        )}Reducer as ${key}} from './features/${path}.reducer';`,
  )
  .join('\n')}
const slices = {${Object.keys(features)}};
const base = (state,action) => {
  const result={...state};
  for (const [k,r] of Object.entries(slices)) if(state[k]) result[k]=r(state[k],action);
  return result;
};
export const reduce = [${meta.map((m) => m[1])}].reduceRight((r,m)=>m(r),base);
`;
await build({
  stdin: { contents: source, resolveDir: app },
  bundle: true,
  platform: 'node',
  target: 'es2023',
  format: 'esm',
  absWorkingDir: root,
  outfile: resolve('vendor/reducers.js'),
  external: ['@angular/*', '@ngrx/*', 'rxjs', 'rxjs/*'],
  banner: { js: `// Generated by scripts/reducers.mjs from SP ${sha}; MIT, see LICENSE` },
  define: { window: 'undefined', document: 'undefined', navigator: 'undefined', 'navigator.userAgent': '""' },
  drop: ['console', 'debugger'],
  plugins: [
    {
      name: 'headless',
      setup(b) {
        b.onLoad({ filter: /\/core\/log\.ts$/ }, () => ({
          contents: `
      const noop=()=>{};
      export const Log=new Proxy({},{get:()=>noop}), TaskLog=Log,SyncLog=Log,OpLog=Log,
      PluginLog=Log,IssueLog=Log,DroidLog=Log;`,
        }));
        b.onLoad({ filter: /\/util\/dev-error\.ts$/ }, () => ({
          contents: `
      export function devError(){throw Error('REDUCER')}`,
        }));
        b.onLoad({ filter: /\/util\/is-(android-web-view|native-platform)\.ts$/ }, (args) => ({
          contents: [...readFileSync(args.path, 'utf8').matchAll(/export const (\w+)/g)]
            .map(([, name]) => `export const ${name}=false;`)
            .join('\n'),
        }));
      },
    },
  ],
});
