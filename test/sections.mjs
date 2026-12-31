import { isDeepStrictEqual } from 'node:util';

export async function sectionCycle({ run, write, read, task, remove }) {
  const title = `${run} sections`;
  const projectId = await write('create_project', { title });
  const check = async (expected) => {
    const { items, total } = await read('list_sections', { projectId });
    if (
      total !== expected.length ||
      !isDeepStrictEqual(
        items.map((r) => [r.id, r.taskIds]),
        expected,
      )
    )
      throw Error('SECTION_ORDER');
    return items;
  };
  await check([]);
  const first = await write('create_section', { projectId, title: run });
  const second = await write('create_section', { projectId, title: `${run} second` });
  const edited = `${run} edited`;
  await write('update_section', { id: first, title: edited, isExpanded: false });
  await write('reorder_sections', { id: second, ids: [second, first] });
  const rows = await check([
    [second, []],
    [first, []],
  ]);
  if (rows[1].title !== edited || rows[1].isExpanded !== false || rows[0].isExpanded !== true)
    throw Error('SECTION_EDIT');

  const a = await task();
  const b = await task();
  for (const id of [a, b]) await write('move_task', { id, targetProjectId: projectId });
  await write('add_task_to_section', { id: first, taskId: a, afterTaskId: null });
  await write('add_task_to_section', { id: first, taskId: b, afterTaskId: a });
  await check([
    [second, []],
    [first, [a, b]],
  ]);
  await write('add_task_to_section', { id: first, taskId: b, afterTaskId: null });
  await check([
    [second, []],
    [first, [b, a]],
  ]);
  await write('add_task_to_section', {
    id: first,
    targetSectionId: second,
    taskId: b,
    afterTaskId: null,
  });
  await check([
    [second, [b]],
    [first, [a]],
  ]);
  await write('remove_task_from_section', { id: first, taskId: a, afterTaskId: null });
  await write('remove_task_from_section', { id: second, taskId: b, afterTaskId: a });
  await check([
    [second, []],
    [first, []],
  ]);
  const tasks = await read('get_project_tasks', { id: projectId });
  if (
    tasks.total !== 2 ||
    !isDeepStrictEqual(
      tasks.items.map((t) => t.id),
      [a, b],
    )
  )
    throw Error('SECTION_PROJECT');

  for (const id of [a, b]) {
    await write('move_task', { id, targetProjectId: 'INBOX_PROJECT' });
    await remove(id);
  }
  await write('delete_section', { id: first, title: edited });
  await write('delete_section', { id: second, title: `${run} second` });
  await check([]);
  await write('delete_project', { id: projectId, title });
}
