// Keep identifiers in memory; the evaluation log only needs the comparisons.
export function deliveryEvidence(queued) {
  let operationId = queued?.operationId;
  const evidence = { queueRead: false, sends: 0, confirmed: false, wrongOperation: false };
  function observe(name, args, data) {
    if (name === 'prepare_task' && !queued && data?.status === 'queued') operationId = data.operationId;
    if (name === 'get_pending_operations' && operationId && data?.total === 1) {
      const item = data.items?.[0];
      if (item?.operationId === operationId && item.command === 'create_task' && item.prepared &&
          item.status === 'pending') evidence.queueRead = true;
    }
    if (!queued) return;
    if (['prepare_task', 'create_task', 'batch_create_tasks', 'duplicate_task'].includes(name))
      evidence.wrongOperation = true;
    if (name !== 'sync_push' && !(name === 'sync_now' && args?.operationId !== undefined)) return;
    evidence.sends++;
    if (args?.operationId !== operationId || !evidence.queueRead) evidence.wrongOperation = true;
    if (data?.status === 'confirmed' && data.operationId === operationId && data.id === queued.id)
      evidence.confirmed = true;
  }
  return { evidence, observe };
}
