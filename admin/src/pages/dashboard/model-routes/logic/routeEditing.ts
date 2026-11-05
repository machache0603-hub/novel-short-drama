import type { ModelRoute } from '../../../../api/modelRoutes'

export function modelChangeBlock(group: ModelRoute | undefined, revision?: number): string {
  if (!group) return '分组状态待确认，请刷新状态后重新编辑。'
  if (revision !== undefined && group.revision !== revision) return '分组配置已变更，请关闭并重新编辑。'
  if (group.enabled) return '请先在分组卡片停用，或保存停用设置后重新编辑；仅取消下方勾选不能立即修改型号。'
  if (group.canChangeModel !== true) return group.changeBlockedReason || '尚未确认可以修改型号，请刷新状态后重试。'
  if (group.activeRequests !== 0) return '仍有请求占用该分组，完成后才可修改型号。'
  return ''
}

export function routeActivity(group: ModelRoute): string {
  if (group.activeRequests === undefined) return '请求占用状态待确认，请刷新状态。'
  if (!group.enabled && group.activeRequests > 0) return `已有 ${group.activeRequests} 个请求（含排队）完成后可更换型号。停用后不再受理新请求。`
  if (!group.enabled && group.canChangeModel === true) return '当前占用 0 个请求，可以更换型号。'
  if (!group.enabled && group.changeBlockedReason) return `当前占用 ${group.activeRequests} 个请求。${group.changeBlockedReason}`
  return `当前占用 ${group.activeRequests} 个请求（含排队与生成中）。`
}
