import type { ApiVideoSubmission } from '../../../api/workflow'
import type { FlowEdge, FlowNode } from './types'
import type { CanvasSaveSnapshot } from './canvasSaveSession'
import type { IndependentVideoInput } from './independentVideoInput'
import { nodeTaskDraft } from './nodeTaskDraft'

export function savedNodeVersions(nodes: FlowNode[]): Record<string, string> {
  return Object.fromEntries(nodes.filter(node => node.taskRevision != null).map(node => [node.id, node.taskRevision!]))
}
export function queuedSaveNodeVersions(original: Record<string, string>, sent: FlowNode[], current: FlowNode[], saved: FlowNode[], sentEdges: FlowEdge[] = [], currentEdges: FlowEdge[] = []): Record<string, string> {
  const latest = new Map(saved.map(node => [node.id, node.taskRevision])), local = new Map(current.map(node => [node.id, node]))
  const versions = { ...original }
  const incoming = (edges: FlowEdge[]) => {
    const byId = new Map<string, FlowEdge[]>()
    for (const edge of edges) if (edge.kind !== 'version') {
      const list = byId.get(edge.to) ?? []
      list.push({ from: edge.from, to: edge.to, fromPort: edge.fromPort ?? '', toPort: edge.toPort ?? '' }); byId.set(edge.to, list)
    }
    return byId
  }
  const beforeEdges = incoming(sentEdges), afterEdges = incoming(currentEdges)
  for (const node of sent) {
    const revision = latest.get(node.id), now = local.get(node.id)
    if (!revision || revision === original[node.id] || !now) continue
    const content = (value: FlowNode) => JSON.stringify({ ...nodeTaskDraft(value), title: '', titleSource: undefined, icon: '', x: 0, y: 0,
      image: value.image, imageCategory: value.imageCategory, imageSubject: value.imageSubject, imagePreset: value.imagePreset, canvasActionFor: value.canvasActionFor, videoPreferred: value.videoPreferred })
    // 只有当前仍要保存的同一份内容才可继承本页面刚确认的新基线；旧内容绝不借新版本覆盖。
    if (content(node) === content(now) && JSON.stringify(beforeEdges.get(node.id) ?? []) === JSON.stringify(afterEdges.get(node.id) ?? [])) versions[node.id] = revision
  }
  return versions
}
export function applySavedNodeRevisions(nodes: FlowNode[], revisions?: Record<string, string>): FlowNode[] {
  if (!revisions) return nodes
  let changed = false
  const next = nodes.map(node => {
    const revision = revisions[node.id]
    if (!revision || revision === node.taskRevision) return node
    changed = true; return { ...node, taskRevision: revision }
  })
  return changed ? next : nodes
}
// 迟到的旧保存回执不得把更新的节点版本回退；请求期间的新编辑仅推进基线版本。
export function mergeSavedNodeRevisions(current: FlowNode[], sent: FlowNode[], saved: FlowNode[]): FlowNode[] {
  const versions = new Map(sent.map(node => [node.id, node.taskRevision])), after = new Map(saved.map(node => [node.id, node.taskRevision]))
  let changed = false
  const next = current.map(node => {
    const revision = after.get(node.id)
    if (!revision || node.taskRevision !== versions.get(node.id) || node.taskRevision === revision) return node
    changed = true; return { ...node, taskRevision: revision }
  })
  return changed ? next : current
}

// 整图保存发出后，独立提交可能先确认较新的草稿。旧保存回执只能确认其自身版本。
export function mergeCanvasSavedBaseline(current: CanvasSaveSnapshot | null, persisted: CanvasSaveSnapshot, versions: Record<string, string>): CanvasSaveSnapshot {
  if (!current) return persisted
  const protectedNodes = new Map(current.nodes.filter(node => node.taskRevision && node.taskRevision !== versions[node.id]).map(node => [node.id, node]))
  if (!protectedNodes.size) return persisted
  const kept = new Set<string>()
  const nodes = persisted.nodes.map(node => {
    const newer = protectedNodes.get(node.id)
    if (!newer || newer.taskRevision === node.taskRevision) return node
    kept.add(node.id); return newer
  })
  const known = new Set(persisted.nodes.map(node => node.id))
  for (const [id, node] of protectedNodes) if (!known.has(id)) { kept.add(id); nodes.push(node) }
  if (!kept.size) return persisted
  const edges = [...persisted.edges.filter(edge => !kept.has(edge.to)), ...current.edges.filter(edge => kept.has(edge.to))]
  return { ...persisted, nodes, edges }
}

// 图片独立提交共用同一确认逻辑：只确认本次实际保存的节点和当前任务的入边。
export function acknowledgeVideoInput(saved: CanvasSaveSnapshot | null, input: Pick<IndependentVideoInput, 'node' | 'nodes' | 'edges' | 'expanded'>, receipt: Pick<ApiVideoSubmission, 'revisions' | 'nodeRevision'>): CanvasSaveSnapshot | null {
  if (!saved || !input.node) return saved
  const revisions = { ...receipt.revisions, ...(receipt.nodeRevision ? { [input.node.id]: receipt.nodeRevision } : {}) }
  const before = new Map(saved.nodes.map(node => [node.id, node]))
  const accepted = new Map(input.nodes.filter(node => revisions[node.id] && (!before.has(node.id) || before.get(node.id)?.taskRevision === node.taskRevision))
    .map(node => [node.id, { ...node, taskRevision: revisions[node.id] }]))
  const edgeOwners = new Set([...accepted.keys()].filter(id => id === input.node!.id || input.expanded.has(id)))
  const nodes = saved.nodes.map(node => { const updated = accepted.get(node.id); accepted.delete(node.id); return updated ?? node })
  nodes.push(...accepted.values())
  // 只确认本次明确保存入边的节点，结果来源节点不会清空其原有输入。
  const edges = [...saved.edges.filter(edge => !edgeOwners.has(edge.to) || edge.kind === 'version'), ...input.edges.filter(edge => edgeOwners.has(edge.to))]
  return { ...saved, nodes, edges }
}

// 独立提交确认后，若与保存基线的差异只来自本次已被服务器确认、且请求发出后未再修改的节点和目标入边，
// 直接采用当前图为基线，避免为一次单任务提交再整图保存。只做引用比较，不序列化节点。
export function cleanAfterAcknowledge(saved: CanvasSaveSnapshot | null, current: { nodes: FlowNode[]; edges: FlowEdge[]; groups: CanvasSaveSnapshot['groups'] }, sent: readonly FlowNode[], target: string, sentEdges: readonly FlowEdge[]): boolean {
  if (!saved || saved.groups !== current.groups || saved.nodes.length !== current.nodes.length) return false
  const sentById = new Map(sent.map(node => [node.id, node])), savedById = new Map(saved.nodes.map(node => [node.id, node]))
  for (const node of current.nodes) {
    const original = sentById.get(node.id)
    if (original ? node !== original : savedById.get(node.id) !== node) return false
  }
  const targetEdges = current.edges.filter(edge => edge.to === target && edge.kind !== 'version')
  if (targetEdges.length !== sentEdges.length || targetEdges.some((edge, i) => edge !== sentEdges[i])) return false
  const savedEdges = new Set(saved.edges), others = current.edges.filter(edge => edge.to !== target || edge.kind === 'version')
  return others.every(edge => savedEdges.has(edge)) && saved.edges.filter(edge => edge.to !== target || edge.kind === 'version').length === others.length
}
