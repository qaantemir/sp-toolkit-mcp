import { isDeepStrictEqual } from 'node:util';

export async function attachmentCycle({ run, write, read, task, remove }) {
  const id = await task();
  const list = async () => {
    const { items, total } = await read('list_link_attachments', { id });
    if (items.length !== total) throw Error('SCOPE');
    return items;
  };
  if ((await list()).length) throw Error('OCCUPIED');
  const url = 'https://example.test/docs/start';
  await write('add_link_attachment', { id, url, title: run });
  const added = await list();
  const attachmentId = added[0]?.id;
  if (!attachmentId || !isDeepStrictEqual(added, [{ id: attachmentId, url, title: run }]))
    throw Error('ATTACHMENT_ADD');
  const edited = { url: `${url}/guide`, title: `${run} guide` };
  await write('update_link_attachment', { id, attachmentId, ...edited });
  if (!isDeepStrictEqual(await list(), [{ id: attachmentId, ...edited }]))
    throw Error('ATTACHMENT_UPDATE');
  await write('remove_link_attachment', { id, attachmentId, url: edited.url });
  if ((await list()).length) throw Error('ATTACHMENT_CLEANUP');
  await remove(id);
}
