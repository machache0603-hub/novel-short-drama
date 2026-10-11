import { NODE_H, NODE_W } from './graph'
import { nodePorts, upstreamNodeIndex } from './nodePorts'
import { assembleEffectiveInput } from './nodeViews'
import { hasVideoInputOverride, inputPatch } from './taskInput'
import { collectVideoReferences } from './videoModes'
import type { FlowEdge, FlowNode, NodeRun } from './types'

interface NodeBounds { x: number; y: number; width: number; height: number }
const VERSION_GAP = 40

export function shouldCreateVideoVersion(node: FlowNode | undefined, run: NodeRun | undefined) {
  return node?.role === 'video' && !!run && (run.status === 'done' || run.status === 'failed' || !!run.outputAssetId)
}

// 保存当前输入与参考图快照，只连接原视频 → 新版本；不把视频产物说明当作提示词。
export function createVideoVersion(nodes: FlowNode[], edges: FlowEdge[], sourceId: string, id: string, geometry: ReadonlyMap<string, NodeBounds> = new Map(), states: Record<string, NodeRun> = {}) {
  const source = nodes.find((node) => node.id === sourceId)
  if (!source || source.role !== 'video' || !id || nodes.some((node) => node.id === id)) return null
  const upstream = upstreamNodeIndex(edges)
  const byId = new Map(nodes.map(node => [node.id, node]))
  if ((upstream.get(sourceId) ?? []).some((upId) => !((byId.get(upId)?.role === 'image' || byId.get(upId)?.mediaDisplayOnly) && byId.get(upId)?.attachments?.length) && (states[upId]?.status !== 'done' || (!hasVideoInputOverride(source) && states[upId]?.outputTruncated)))) throw new Error('上游输入尚未完整读取，请等待上游完成后重新生成')
  const references = collectVideoReferences(sourceId, nodes, edges)
  const input = assembleEffectiveInput(source, byId, upstream, states)
    .replace(/\{\{图片:([^:}]+):([^}]+)\}\}/g, (token, nodeId: string) => {
      const ref = references.find(item => item.nodeId === nodeId)
      return ref ? `{{参考图:${ref.assetId}}}` : token
    })
    .replace(/\{\{参考图:([^}]+)\}\}/g, (token, assetId: string) => {
      const ref = references.find(item => item.assetId === assetId) ?? references.find(item => item.previousAssetIds?.includes(assetId))
      return ref ? `{{参考图:${ref.assetId}}}` : token
    })
  const bounds = (node: FlowNode): NodeBounds => geometry.get(node.id) ?? { x: node.x, y: node.y, width: NODE_W, height: NODE_H }
  const origin = bounds(source)
  const x = origin.x + origin.width + VERSION_GAP
  let y = origin.y
  // 在原节点右侧查找空位，向下避开已有节点（包含不同比例的图片）。
  const obstacles = nodes.map(bounds)
  for (let i = 0; i <= obstacles.length; i++) {
    const collisions = obstacles.filter((box) => x < box.x + box.width + VERSION_GAP && x + origin.width + VERSION_GAP > box.x && y < box.y + box.height + VERSION_GAP && y + origin.height + VERSION_GAP > box.y)
    if (!collisions.length) break
    y = Math.max(...collisions.map((box) => box.y + box.height + VERSION_GAP))
  }
  const baseTitle = source.title.replace(/ · 版本 \d+$/, '')
  const titles = new Set(nodes.map((node) => node.title))
  let version = 2
  while (titles.has(`${baseTitle} · 版本 ${version}`)) version++
  const copy: FlowNode = {
    ...structuredClone(source),
    ...inputPatch(input),
    // Legacy nodes may omit the optional-at-runtime field; normalize it while
    // preserving an existing hidden task instruction on the new version.
    instructions: source.instructions ?? '',
    videoPreferred: false,
    resultCurrentId: undefined,
    resultHistory: undefined,
    videoInputOverride: undefined,
    id,
    title: `${baseTitle} · 版本 ${version}`,
    x,
    y,
  }
  if (copy.video) {
    for (const key of ['firstFrameAssetId', 'lastFrameAssetId'] as const) {
      const value = copy.video[key]
      if (value && !references.some(ref => ref.assetId === value)) copy.video[key] = references.find(ref => ref.previousAssetIds?.includes(value))?.assetId ?? value
    }
  }
  const known = new Set((copy.attachments ?? []).map((att) => att.assetId))
  for (const ref of references) {
    if (!known.has(ref.assetId)) {
      const { assetId, name, kind, mime, size } = ref
      copy.attachments = [...(copy.attachments ?? []), { assetId, name, kind, mime, size }]
      known.add(assetId)
    }
  }
  // 用户关闭过接口时补齐必要连接点，不覆盖已有接口或改动历史产物。
  const parent = nodePorts(source, 'output').length ? source : { ...source, outputs: [{ id: 'output', name: '输出', side: 'right' as const }] }
  if (!nodePorts(copy, 'input').length) copy.inputs = [{ id: 'input', name: '输入', side: 'left' }]
  const link: FlowEdge = { from: sourceId, to: id, fromPort: nodePorts(parent, 'output')[0].id, toPort: nodePorts(copy, 'input')[0].id, kind: 'version' }
  return { node: copy, nodes: [...nodes.map((node) => node.id === sourceId ? parent : node), copy], edges: [...edges, link] }
}
