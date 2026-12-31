import { isDeepStrictEqual } from 'node:util';

export async function boardCycle(options) {
  const { run, write, read, reorder } = options;
  if (typeof run !== 'string' || !run.trim()) throw Error('OWNER');
  if (reorder !== undefined && typeof reorder !== 'function') throw Error('SCOPE');
  const list = async () => {
    const { items, total } = await read('list_boards', {
      limit: 100,
      includePanels: true,
    });
    if (items.length !== total) throw Error('SCOPE');
    return items;
  };
  const before = await list();
  const title = `${run} board`;
  const renamed = `${title} edited`;
  const second = `${title} second`;
  if (before.length > (reorder ? 98 : 99) || before.some((b) => b.title.startsWith(title)))
    throw Error('OCCUPIED');
  const own = [];
  const check = async (code = 'OWNER') => {
    if (!isDeepStrictEqual(await list(), [...before, ...own])) throw Error(code);
  };
  const create = async (title) => {
    const id = await write('create_board', { title });
    if (
      typeof id !== 'string' ||
      !id.startsWith('mcp-board-') ||
      [...before, ...own].some((b) => b.id === id)
    )
      throw Error('OWNER');
    const board = { id, title, cols: 2, panelCount: 2 };
    board.panels = ['TO_DO', 'DONE'].map((key) => ({
      id: `${id}-${key}`,
      title: `F.BOARDS.DEFAULT.${key}`,
    }));
    own.push(board);
    await check();
    return board;
  };
  const setHeading = async (board, title) => {
    const panel = board.panels[0];
    const id = await write('rename_board_panel', { id: board.id, panelId: panel.id, title });
    if (id !== board.id) throw Error('OWNER');
    panel.title = title;
    await check();
  };
  try {
    const first = await create(title);
    if ((await write('rename_board', { id: first.id, title: renamed })) !== first.id)
      throw Error('OWNER');
    first.title = renamed;
    await check();
    await setHeading(first, `${run} ready`);
    if (reorder) {
      const last = await create(second);
      // SP declares the full order, including unchanged pre-existing IDs.
      const ids = [...before.map((b) => b.id), last.id, first.id];
      if ((await reorder(ids)) !== ids[0]) throw Error('OWNER');
      own.reverse();
    }
  } finally {
    if (own.length) await check();
    while (own.length) {
      const board = own.at(-1);
      if (board.panels[0].title !== 'F.BOARDS.DEFAULT.TO_DO')
        await setHeading(board, 'F.BOARDS.DEFAULT.TO_DO');
      const { id, title } = board;
      if ((await write('delete_board', { id, title })) !== id) throw Error('CLEANUP');
      own.pop();
      await check('CLEANUP');
    }
  }
}
