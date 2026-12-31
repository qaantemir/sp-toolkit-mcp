import { connect } from './client';

try {
  const { seq, state } = await connect(process.env)();
  console.error(
    JSON.stringify({
      seq,
      tasks: state.task.ids.length,
      projects: state.project.ids.length,
      tags: state.tag.ids.length,
    }),
  );
} catch (error) {
  const code = error instanceof Error ? error.message : '';
  console.error(
    /^(CONFIG|NETWORK|AUTH|HTTP|CONTRACT|GAP|ORDER|SCHEMA|E2EE|CLOCK|DECRYPT|SNAPSHOT|REFERENCE|DELTA|UNSUPPORTED|NO_BASE|PAGE_LIMIT)$/.test(
      code,
    )
      ? code
      : 'FAILED',
  );
  process.exitCode = 1;
}
