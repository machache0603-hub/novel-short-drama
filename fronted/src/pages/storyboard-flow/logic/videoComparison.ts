import type { FlowEdge, FlowNode, NodeRun, VideoParams } from './types'
import { assetRawUrl } from '../../../api/asset'
import { assembleEffectiveInput } from './nodeViews'
import { upstreamNodeIndex } from './nodePorts'
import { taskMediaSaveTarget } from './canvasSaveFile'

export function videoFamilies(nodes: FlowNode[], edges: FlowEdge[]) {
  const videos = nodes.filter(node => node.role === 'video'), byId = new Map(videos.map(node => [node.id, node]))
  const links = new Map<string, string[]>()
  for (const edge of edges) if (edge.kind === 'version' && byId.has(edge.from) && byId.has(edge.to)) {
    links.set(edge.from, [...(links.get(edge.from) ?? []), edge.to]); links.set(edge.to, [...(links.get(edge.to) ?? []), edge.from])
  }
  const seen = new Set<string>(), families: { id: string; title: string; nodes: FlowNode[] }[] = []
  for (const node of videos) {
    if (seen.has(node.id)) continue
    const ids = [node.id]; seen.add(node.id)
    for (let i = 0; i < ids.length; i++) for (const id of links.get(ids[i]) ?? []) if (!seen.has(id)) { seen.add(id); ids.push(id) }
    families.push({ id: node.id, title: node.title, nodes: ids.map(id => byId.get(id)!) })
  }
  return families
}
export function preferVideo(nodes: FlowNode[], edges: FlowEdge[], id: string) {
  const family = videoFamilies(nodes, edges).find(item => item.nodes.some(node => node.id === id))
  if (!family) return nodes
  const ids = new Set(family.nodes.map(node => node.id))
  return nodes.map(node => ids.has(node.id) && !!node.videoPreferred !== (node.id === id) ? { ...node, videoPreferred: node.id === id } : node)
}
export function comparisonVersion(node: FlowNode, nodes: FlowNode[], edges: FlowEdge[], states: Record<string, NodeRun>) {
  const run = states[node.id], snapshot = run?.videoSnapshot
  return { id: node.id, title: node.title, preferred: !!node.videoPreferred,
    ...taskMediaSaveTarget({ assetId: run?.outputAssetId ?? '', name: '视频', mime: run?.outputMime, kind: 'video' }, node),
    url: run?.outputAssetId ? assetRawUrl(run.outputAssetId) : '', playable: !!run?.outputAssetId && !!run.outputMime?.startsWith('video/'),
    notice: run?.outputMime === 'image/gif' ? '历史模拟动图，无法作为视频同步播放' : run?.status === 'failed' ? '此版本生成失败' : '此版本暂无视频产物',
    prompt: snapshot && !run.snapshotTruncated ? snapshot.prompt : assembleEffectiveInput(node, new Map(nodes.map(item => [item.id, item])), upstreamNodeIndex(edges), states),
    params: snapshot?.params ?? node.video ?? {}, model: snapshot?.model ?? node.model,
    references: snapshot?.references ?? (node.attachments ?? []).filter(item => item.kind === 'img').map(item => item.name),
    snapshotLabel: snapshot ? run.snapshotTruncated ? '快照未读取完整' : '生成时的请求快照' : '历史产物未保存快照，展示当前任务配置',
  }
}
export function parameterComparison(left: { params: VideoParams; model: string; references: string[] }, right: { params: VideoParams; model: string; references: string[] }) {
  const mode = (value?: string) => ({ text: '文生视频', omni: '全模态', frames: '首尾帧' })[value ?? ''] ?? (value || '默认')
  const rows = [
    ['模型', left.model || '默认', right.model || '默认'], ['模式', mode(left.params.mode), mode(right.params.mode)],
    ['时长', left.params.durationSec ? `${left.params.durationSec} 秒` : '默认', right.params.durationSec ? `${right.params.durationSec} 秒` : '默认'],
    ['画面比例', left.params.aspectRatio || '默认', right.params.aspectRatio || '默认'], ['分辨率', left.params.resolution || '默认', right.params.resolution || '默认'],
    ['随机种子', left.params.seed == null ? '随机' : String(left.params.seed), right.params.seed == null ? '随机' : String(right.params.seed)],
    ['生成声音', left.params.generateAudio == null ? '默认' : left.params.generateAudio ? '有声' : '无声', right.params.generateAudio == null ? '默认' : right.params.generateAudio ? '有声' : '无声'],
    ['运镜方式', left.params.cameraMovement || '默认', right.params.cameraMovement || '默认'],
    ['首帧', left.params.firstFrameAssetId || '未指定', right.params.firstFrameAssetId || '未指定'], ['尾帧', left.params.lastFrameAssetId || '未指定', right.params.lastFrameAssetId || '未指定'],
    ['参考素材', left.references.join('、') || '无', right.references.join('、') || '无'],
  ]
  return rows.map(([label, before, after]) => ({ label, before, after, changed: before !== after }))
}
