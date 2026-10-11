import { selectedResultState } from './nodeResultSelection'
import type { FlowNode, NodeRun, UpstreamTextReference } from './types'

/**
 * 直接连线的文字上游展示项。
 *
 * 上游正文仍由运行编排层作为当前任务的输入传递；这里仅提供编辑器顶部的
 * 展示快照，避免把一整段上游输出塞进下方正文输入框。媒体节点和图片节点
 * 不属于文字输入，因此由各自的参考素材组件处理。
 */
export function upstreamTextReferences(
  node: Pick<FlowNode, 'id'>,
  upstreamNodes: FlowNode[],
  runStates: Record<string, NodeRun>,
): UpstreamTextReference[] {
  const seen = new Set<string>()
  const result: UpstreamTextReference[] = []
  for (const source of upstreamNodes) {
    if (source.id === node.id || seen.has(source.id) || source.role === 'image' || source.mediaDisplayOnly) continue
    seen.add(source.id)
    const state = selectedResultState(source, upstreamNodes) ?? runStates[source.id]
    result.push({
      id: source.id,
      title: source.title?.trim() || '上游任务',
      text: state?.output ?? '',
      status: state?.status ?? 'idle',
      ready: state?.status === 'done',
      truncated: !!state?.outputTruncated,
    })
  }
  return result
}

export function upstreamTextPreview(text: string, max = 180): string {
  const value = text.replace(/\s+/g, ' ').trim()
  if (value.length <= max) return value
  return `${value.slice(0, Math.max(0, max - 1))}…`
}

export function upstreamTextStatus(item: UpstreamTextReference): string {
  if (item.truncated) return '输出较长'
  if (item.ready) return '已完成'
  if (item.status === 'running' || item.status === 'queued') return '生成中'
  if (item.status === 'failed') return '失败'
  return '待运行'
}
