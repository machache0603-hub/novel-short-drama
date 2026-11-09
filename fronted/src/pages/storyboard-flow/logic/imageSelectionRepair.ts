import type { ApiImageSelectionRepair } from '../../../api/workflow'
import type { FlowNode } from './types'

type ImageState = Pick<FlowNode, 'id' | 'role' | 'imageDisplayOnly' | 'imageGeneration' | 'imageHistory' | 'imageCurrentId' | 'attachments'>

export function missingImageSelection(node: ImageState) {
  return node.role === 'image' && (!!node.imageCurrentId || !!node.imageHistory?.length)
    && !node.imageHistory?.some(v => v.id && v.id === node.imageCurrentId)
}

// 与服务端同一规则：仅补齐同节点、同版本、同资产的缺失关联；歧义或冲突不猜选。
export function repairImageSelection(node: ImageState, stored: ImageState): Partial<FlowNode> | undefined {
  if (!missingImageSelection(node) || node.id !== stored.id || stored.role !== 'image' || !!node.imageDisplayOnly !== !!stored.imageDisplayOnly) return
  if (node.imageGeneration && (!stored.imageGeneration || node.imageGeneration.id !== stored.imageGeneration.id)) return
  const versions = new Map((stored.imageHistory ?? []).map(v => [v.id, v]))
  if (versions.size !== stored.imageHistory?.length || [...versions.values()].some(v => !v.id || v.attachment.kind !== 'img' || !v.attachment.assetId || !['generated', 'asset', 'upload'].includes(v.source))) return
  const seen = new Set<string>()
  for (const version of node.imageHistory ?? []) {
    const known = versions.get(version.id)
    if (!known || seen.has(version.id) || version.source !== known.source || version.attachment.kind !== 'img' || version.attachment.assetId !== known.attachment.assetId) return
    seen.add(version.id)
  }
  const id = node.imageCurrentId || (node.imageHistory?.length === 1 ? node.imageHistory[0].id : '')
  const version = versions.get(id), attachments = node.attachments ?? []
  if (!version || attachments.length > 1 || attachments.some(a => a.kind !== 'img' || a.assetId !== version.attachment.assetId)) return
  return { imageCurrentId: id, imageHistory: seen.has(id) ? node.imageHistory : [...node.imageHistory ?? [], version], attachments: [{ ...version.attachment }] }
}

export function repairCanvasImageSelections(nodes: FlowNode[], stored: FlowNode[]) {
  const byId = new Map(stored.map(node => [node.id, node]))
  let changed = false
  const next = nodes.map(node => {
    const source = byId.get(node.id), patch = source && repairImageSelection(node, source)
    if (!patch) return node
    changed = true
    return { ...node, ...patch }
  })
  return changed ? next : nodes
}

export function savedImageSelectionNodes(nodes: FlowNode[], repairs?: ApiImageSelectionRepair[]) {
  if (!repairs?.length) return nodes
  const byId = new Map(repairs.map(item => [item.nodeId, item]))
  let changed = false
  const next = nodes.map(node => {
    const repair = byId.get(node.id)
    if (!repair || !missingImageSelection(node)) return node
    const selected = repair.imageHistory.find(v => v.id === repair.imageCurrentId && v.attachment.kind === 'img' && v.attachment.assetId)
    if (!selected || repair.attachments.length !== 1 || repair.attachments[0].assetId !== selected.attachment.assetId || repair.attachments[0].kind !== 'img') return node
    const known = new Map(repair.imageHistory.map(v => [v.id, v]))
    if (known.size !== repair.imageHistory.length || node.imageHistory?.some(v => known.get(v.id)?.attachment.assetId !== v.attachment.assetId || known.get(v.id)?.source !== v.source)) return node
    changed = true
    return { ...node, imageHistory: repair.imageHistory, imageCurrentId: repair.imageCurrentId, attachments: repair.attachments }
  })
  return changed ? next : nodes
}

// 保存期间编辑正文可以继续；只在版本字段及生成生命周期仍未改变时接纳修正。
// 删除、重建、切换类型、采用其他版本或新任务之后，旧回执不能改动该节点。
export function mergeSavedImageSelections(current: FlowNode[], submitted: FlowNode[], saved: FlowNode[]) {
  if (submitted === saved) return current
  if (current === submitted) return saved
  const before = new Map(submitted.map(node => [node.id, node])), after = new Map(saved.map(node => [node.id, node]))
  let changed = false
  const next = current.map(node => {
    const original = before.get(node.id), updated = after.get(node.id)
    if (!original || !updated || updated === original || node.role !== original.role || node.imageDisplayOnly !== original.imageDisplayOnly
      || node.imageCurrentId !== original.imageCurrentId || node.imageHistory !== original.imageHistory || node.attachments !== original.attachments
      || node.imageGeneration !== original.imageGeneration) return node
    changed = true
    return { ...node, imageCurrentId: updated.imageCurrentId, imageHistory: updated.imageHistory, attachments: updated.attachments }
  })
  return changed ? next : current
}

export function imageSaveIssueHint(nodes: FlowNode[]) {
  const invalid = nodes.filter(missingImageSelection)
  if (!invalid.length) return ''
  return `涉及图片块：${invalid.slice(0, 3).map(n => `「${(n.title || n.id).slice(0, 50)}」`).join('、')}${invalid.length > 3 ? `等 ${invalid.length} 个` : ''}。当前页面草稿已保留。`
}
