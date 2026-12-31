import { isDeepStrictEqual } from 'node:util';

export async function plannerTransferCycle({ run, write, read, task, remove }) {
  const prevDay = '2099-02-02';
  const newDay = '2099-02-01';
  const check = async (expected) => {
    const { items, total } = await read('get_planner', { from: newDay, to: prevDay });
    if (
      total !== expected.length ||
      !isDeepStrictEqual(items.map((t) => [t.id, t.dueDay]), expected) ||
      items.some((t) => t.title !== run || t.projectId !== 'INBOX_PROJECT' || t.dueWithTime != null)
    ) throw Error('PLANNER_TRANSFER');
  };
  const cleanup = async (id) => {
    const t = await read('get_task', { id });
    if (
      t.id !== id || t.title !== run || t.projectId !== 'INBOX_PROJECT' || t.parentId ||
      t.subTaskIds?.length || t.tagIds.length || t.repeatCfgId || t.isDone || t.timeSpent ||
      t.dueWithTime != null || t.remindAt != null || (t.dueDay && ![prevDay, newDay].includes(t.dueDay))
    ) throw Error('OWNER');
    if (t.dueDay) await write('unschedule_task', { id });
    await remove(id);
  };
  await check([]);
  const ids = [];
  try {
    for (const date of [prevDay, newDay]) {
      const id = await task();
      ids.push(id);
      await write('plan_for_day', { id, date });
    }
    const [id, anchor] = ids;
    await check([[anchor, newDay], [id, prevDay]]);
    await write('transfer_planner_task', { id, prevDay, newDay, targetIndex: 1 });
    await read('sync_pull', { rebuild: true });
    await check([[anchor, newDay], [id, newDay]]);
  } finally {
    for (const id of ids) await cleanup(id);
    await check([]);
  }
}
