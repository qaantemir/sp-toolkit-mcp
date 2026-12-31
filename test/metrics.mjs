import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

export async function metricCycle({ run, write, read }) {
  if (typeof run !== 'string' || !run.trim()) throw Error('OWNER');
  // The ID must be a date. Keep the run marker in notes and avoid the current day.
  const offset = createHash('sha256').update(run).digest().readUInt32BE() % 10000;
  const date = new Date(Date.UTC(1971, 0, 1 + offset)).toISOString().slice(0, 10);
  const day = () => read('get_metric', { date });
  const before = await day();
  if (!isDeepStrictEqual(before, { metric: null })) throw Error('OCCUPIED');
  const id = await write('create_metric', { date, notes: run, impactOfWork: 2 });
  if (id !== date) throw Error('OWNER');
  const expected = {
    id,
    focusSessions: [],
    reflections: [],
    remindTomorrow: false,
    notes: run,
    impactOfWork: 2,
  };
  const check = async () => {
    if (!isDeepStrictEqual(await day(), { metric: expected })) throw Error('OWNER');
  };
  const change = async (name, args) => {
    if ((await write(name, { id, ...args })) !== id) throw Error('OWNER');
  };
  const cleanup = async () => {
    await check();
    await change('delete_metric', { expected });
    if (!isDeepStrictEqual(await day(), before)) throw Error('CLEANUP');
  };
  try {
    await check();
    await change('update_metric', { impactOfWork: 4, energyCheckin: 3 });
    expected.impactOfWork = 4;
    expected.energyCheckin = 3;
    await check();
    await change('log_focus_session', { duration: 60000 });
    expected.focusSessions.push(60000);
  } finally {
    await cleanup();
  }
}
