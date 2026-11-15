export function taskDraftFlushIncludes(event: Event, nodeId?: string) {
  const detail: unknown = 'detail' in event ? event.detail : undefined
  if (!detail || typeof detail !== 'object' || !('nodeIds' in detail)) return true
  return !!nodeId && Array.isArray(detail.nodeIds) && detail.nodeIds.includes(nodeId)
}
