import { assetRawUrl } from '../../../api/asset'
import type { FlowNode, NodeMedia, NodeRole, NodeRun, NodeView } from './types'

export function videoGenerationState(node: Pick<NodeView, 'role' | 'mediaItems' | 'statusCls'>) {
  const hasGeneratedVideo = node.role === 'video' && node.mediaItems.some((item) => item.source === 'output')
  const generating = node.statusCls === 'stRunning' || node.statusCls === 'stQueued'
  return { hasGeneratedVideo, generationLabel: generating ? '生成中…' : hasGeneratedVideo || node.statusCls === 'stFailed' ? '重新生成' : '生成视频' }
}

export function isMediaRole(role?: NodeRole) {
  return role === 'image' || role === 'video'
}

export function nodeClickTarget(role: NodeRole | undefined, fromTitle: boolean) {
  return role === 'video' ? 'instr' : role === 'image' ? 'settings' : fromTitle ? null : 'input'
}

// 视频参考图不冒充视频结果；模拟服务返回 GIF 时按图片渲染。
export function nodeMediaItems(node: FlowNode, run?: NodeRun): NodeMedia[] {
  if (!isMediaRole(node.role) && !node.mediaDisplayOnly) return []
  const items: NodeMedia[] = []
  if (node.role === 'video' && run?.outputAssetId && /^(video|image)\//i.test(run.outputMime ?? '')) {
    items.push({ assetId: run.outputAssetId, name: `${node.title} · 生成结果`, url: assetRawUrl(run.outputAssetId), kind: run.outputMime?.toLowerCase().startsWith('video/') ? 'video' : 'image', source: 'output' })
  }
  const seen = new Set(items.map((item) => item.assetId))
  for (const attachment of node.attachments ?? []) {
    const kind = attachment.mime?.toLowerCase().startsWith('video/') || attachment.kind === 'video' ? 'video'
      : attachment.mime?.toLowerCase().startsWith('image/') || attachment.kind === 'img' ? 'image' : attachment.kind === 'audio' ? 'audio' : null
    if (!kind || !attachment.assetId || seen.has(attachment.assetId) || (node.mediaDisplayOnly ? !kind : kind !== node.role)) continue
    seen.add(attachment.assetId)
    items.push({ assetId: attachment.assetId, name: attachment.name, url: assetRawUrl(attachment.assetId), kind, source: 'attachment' })
  }
  return items
}

export function mediaEmptyText(role: NodeRole | undefined, status: string) {
  if (role === 'image') return '点击编辑，添加图片'
  if (status === 'running' || status === 'queued') return '视频生成中…'
  if (status === 'failed') return '生成失败，点击编辑查看详情'
  return '点击编辑输入与生成参数'
}

export function mediaNotice(node: FlowNode, run?: NodeRun) {
  if (node.role === 'image') return node.imageGeneration?.status === 'running' ? '图片生成中…' : ''
  if (node.role !== 'video') return ''
  if (!node.model) return '未配置视频模型 · 点击配置'
  if (run?.status === 'failed') return '生成失败 · 点击查看原因'
  if (run?.status === 'running' || run?.status === 'queued') return '视频生成中…'
  if (run?.outputMime === 'image/gif') return '模拟动图 · 非真实视频'
  if (node.model === 'mock') return '测试模型 · 不生成真实视频'
  return ''
}

export function equalMediaItems(a: NodeMedia[], b: NodeMedia[]) {
  return a.length === b.length && a.every((item, i) => {
    const next = b[i]
    return item.assetId === next.assetId && item.url === next.url && item.kind === next.kind && item.name === next.name && item.source === next.source
  })
}
