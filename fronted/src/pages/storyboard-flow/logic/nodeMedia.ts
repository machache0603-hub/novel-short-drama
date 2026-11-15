import { assetRawUrl } from '../../../api/asset'
import { imageGenerationProgress } from './imageGenerationProgress'
import { imageNodeReference } from './imageNaming'
import type { FlowNode, NodeMedia, NodeRole, NodeRun, NodeView } from './types'

export function videoGenerationState(node: Pick<NodeView, 'role' | 'mediaItems' | 'statusCls'>) {
  const hasGeneratedVideo = node.role === 'video' && node.mediaItems.some((item) => item.source === 'output')
  const generating = node.statusCls === 'stRunning' || node.statusCls === 'stQueued'
  return { hasGeneratedVideo, generationLabel: generating ? '生成中…' : hasGeneratedVideo || node.statusCls === 'stFailed' ? '重新生成' : '生成视频' }
}

export function isMediaRole(role?: NodeRole) {
  return role === 'image' || role === 'video'
}

// A historical preview never changes the selected result or execution state.
// Failed/queued regeneration can keep showing its last usable video while the
// caller continues to display the current request's status and error.
export function videoPreviewState(node: FlowNode, current?: NodeRun, selected?: NodeRun): NodeRun | undefined {
  const playable = (state?: NodeRun) => state?.status === 'done' && !!state.outputAssetId && /^(video|image)\//i.test(state.outputMime ?? '')
  if (playable(selected)) return selected
  if (playable(current)) return current
  return node.resultHistory?.findLast(result => playable(result.state))?.state
}

export function nodeClickTarget(role: NodeRole | undefined, fromTitle: boolean) {
  if (fromTitle) return null
  return role === 'video' ? 'instr' : role === 'image' ? 'settings' : 'input'
}

// 视频参考图不冒充视频结果；模拟服务返回 GIF 时按图片渲染。
export function nodeMediaItems(node: FlowNode, run?: NodeRun): NodeMedia[] {
  if (!isMediaRole(node.role) && !node.mediaDisplayOnly) return []
  const items: NodeMedia[] = []
  if (node.role === 'video' && run?.outputAssetId && /^(video|image)\//i.test(run.outputMime ?? '')) {
    items.push({ assetId: run.outputAssetId, name: `${node.title} · 生成结果`, mime: run.outputMime, url: assetRawUrl(run.outputAssetId), kind: run.outputMime?.toLowerCase().startsWith('video/') ? 'video' : 'image', source: 'output' })
  }
  const seen = new Set(items.map((item) => item.assetId))
  const selectedImage = node.role === 'image' ? imageNodeReference(node) : undefined
  const attachments = node.role === 'image' ? selectedImage ? [selectedImage] : [] : node.attachments ?? []
  for (const attachment of attachments) {
    const kind = attachment.mime?.toLowerCase().startsWith('video/') || attachment.kind === 'video' ? 'video'
      : attachment.mime?.toLowerCase().startsWith('image/') || attachment.kind === 'img' ? 'image' : attachment.kind === 'audio' ? 'audio' : null
    if (!kind || !attachment.assetId || seen.has(attachment.assetId) || (node.mediaDisplayOnly ? !kind : kind !== node.role)) continue
    seen.add(attachment.assetId)
    items.push({ assetId: attachment.assetId, name: attachment.name, mime: attachment.mime, url: assetRawUrl(attachment.assetId), kind, source: 'attachment' })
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
  if (node.role === 'image') return imageGenerationProgress(node)?.label ?? ''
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
    return item.assetId === next.assetId && item.url === next.url && item.kind === next.kind && item.name === next.name && item.mime === next.mime && item.source === next.source
  })
}
