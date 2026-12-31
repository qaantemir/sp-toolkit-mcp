import { isDeepStrictEqual } from 'node:util';

export async function habitCycle({ run, write, read, date }) {
  if (typeof run !== 'string' || !run.trim()) throw Error('OWNER');
  const list = async () => {
    const { items, total } = await read('list_habits', { limit: 100 });
    if (items.length !== total) throw Error('SCOPE');
    return items;
  };
  const before = await list();
  if (before.length >= 100 || before.some((c) => c.title.startsWith(run))) throw Error('OCCUPIED');

  for (const type of ['StopWatch', 'RepeatedCountdownReminder']) {
    const watch = type === 'StopWatch';
    const title = `${run} ${type}`;
    const settings = {
      title,
      type,
      isEnabled: true,
      isTrackStreaks: true,
      streakMinValue: watch ? 60000 : 2,
      streakMode: 'specific-days',
      streakWeekDays: { 0: true, 1: true, 5: true },
      streakDirection: 'build',
      ...(!watch && { countdownDuration: 300000 }),
    };
    const id = await write('create_habit', settings);
    if (typeof id !== 'string' || !id || before.some((c) => c.id === id)) throw Error('OWNER');
    let expected = { id, ...settings };
    let value;
    const check = async () => {
      const current = await read('get_habit', { id });
      const history = await read('get_habit_history', {
        id,
        from: '0000-01-01',
        to: '9999-12-31',
        limit: 2,
      });
      const entries = value === undefined ? [] : [{ date, value }];
      if (
        !isDeepStrictEqual(current, expected) ||
        history.total !== entries.length ||
        !isDeepStrictEqual(history.items, entries)
      )
        throw Error('OWNER');
    };
    try {
      await check();
      if (watch) {
        for (const duration of [60000, 1234]) {
          await write('add_habit_time', { id, date, duration });
          value = (value ?? 0) + duration;
          await check();
        }
      } else {
        await write('increment_habit', { id, date });
        value = 1;
        await check();
      }
      const changes = watch
        ? {
            isEnabled: false,
            streakMode: 'weekly-frequency',
            streakWeeklyFrequency: 3,
            streakDirection: 'avoid',
          }
        : { countdownDuration: 600000, isTrackStreaks: false };
      await write('update_habit', { id, ...changes });
      expected = watch
        ? { ...expected, ...changes }
        : { id, title, type, isEnabled: true, ...changes };
      if (watch) {
        // The only recorded day exceeds the limit. Every later completed day is clean.
        const { today } = await read('get_today', {});
        const clean = (Date.parse(today) - Date.parse(date)) / 86400000 - 1;
        const { streak } = await read('get_habit_streak', { id });
        if (clean < 14 || streak !== clean) throw Error('STREAK');
      }
    } finally {
      // Check the whole history, including other dates, before destructive cleanup.
      await check();
      if (
        (await write('delete_habit', { id, title })) !== id ||
        !isDeepStrictEqual(await list(), before)
      )
        throw Error('CLEANUP');
    }
  }
}
