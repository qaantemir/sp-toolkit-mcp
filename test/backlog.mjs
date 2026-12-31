import { isDeepStrictEqual } from 'node:util';

// The shared task/remove helpers target Inbox. Keep the whole cycle inside the new project.
export async function backlogCycle({ run, write, read }) {
  const title = `${run} backlog`;
  const projectId = await write('create_project', { title, isEnableBacklog: true });
  const owned = new Map();
  const check = async (expected) => {
    const project = await read('get_project', { id: projectId });
    const { items, total } = await read('get_project_backlog', { id: projectId });
    if (
      project.id !== projectId || project.title !== title || !project.isEnableBacklog ||
      project.main !== 0 || project.backlog !== expected.length || total !== expected.length ||
      !isDeepStrictEqual(items.map((t) => t.id), expected) ||
      items.some((t) => t.projectId !== projectId || t.title !== owned.get(t.id) || t.parentId)
    ) throw Error('BACKLOG');
  };
  await check([]);
  try {
    for (const label of ['first', 'second']) {
      const name = `${title} ${label}`;
      const id = await write('create_task', { projectId, title: name });
      owned.set(id, name);
      await write('move_to_backlog', { id });
    }
    const [a, b] = owned.keys();
    await check([b, a]);
    await write('update_project',{id:projectId,title:title+' edited'});
    for (const hidden of [true,false]) {
      await write('set_project_hidden',{id:projectId,hidden});
      const project=await read('get_project',{id:projectId});
      if (project.isHiddenFromMenu!==hidden || project.title!==title+' edited' || project.isArchived || project.backlog!==2)
        throw Error('BACKLOG');
    }
    await write('update_project',{id:projectId,title});
    await write('reorder_backlog', { id: b, afterTaskId: a });
    await read('sync_pull', { rebuild: true });
    await check([a, b]);
    await write('reorder_backlog', { id: b, afterTaskId: null });
    await check([b, a]);
    await write('move_all_from_backlog',{id:projectId,ids:[b,a]});
    const regular=await read('get_project_tasks',{id:projectId});
    if (regular.total!==2 || !isDeepStrictEqual(regular.items.map(t=>t.id),[b,a]) ||
        (await read('get_project_backlog',{id:projectId})).total!==0) throw Error('BACKLOG');
  } finally {
    for (const [id, name] of owned) {
      const t = await read('get_task', { id });
      if (
        t.id !== id || t.title !== name || t.projectId !== projectId || t.parentId ||
        t.subTaskIds?.length || t.tagIds.length || t.repeatCfgId || t.timeSpent || t.isDone
      ) throw Error('OWNER');
      await write('delete_task', { id, title: name });
    }
    await check([]);
    await write('delete_project', { id: projectId, title });
  }
}
