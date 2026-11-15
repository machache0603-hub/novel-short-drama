import type { ApiImageMerge, ApiImageReferenceLimits, ApiVideoModel } from '../../../api/workflow'
import { currentImage, imageReferenceError, imageVersions } from './imageTask'
import { imageNodeName, imageNodeToken } from './imageNaming'
import { collectImageReferences } from './imageReferences'
import { collectVideoReferences, currentVideoMode, videoReferenceLimits } from './videoModes'
import { edgePortId, MAX_NODE_PORTS, nodePorts } from './nodePorts'
import { wouldCycle } from './graph'
import { pruneGroups } from './workflowGroups'
import type { EditableGraph, FlowEdge, FlowNode, NodePort, PortDirection } from './types'

export interface ImageMergeChoice { key: string; nodeIds: string[]; targetId: string; currentKey: string; enabled: boolean; fixedTarget?: boolean }
export interface ImageMergeVersion { key: string; nodeId: string; nodeTitle: string; versionId: string; assetId: string; name: string; current: boolean }
export interface ImageMergePlan { graph: EditableGraph; requests: ApiImageMerge[]; participantIds: string[]; affectedIds: string[]; targetIds: string[]; removedIds: string[] }
export interface ImageMergeLimits { videoModels?: ApiVideoModel[]; imageLimits?: (node: FlowNode) => ApiImageReferenceLimits }
export interface RecordedImageMerge { request: ApiImageMerge; sourceRevision: string }
const imageName = imageNodeName
export const imageMergeVersionKey = (nodeId: string, versionId: string) => JSON.stringify([nodeId, versionId])

export function imageMergeVersions(graph: EditableGraph, choice: ImageMergeChoice): ImageMergeVersion[] {
  return choice.nodeIds.flatMap(id => {
    const node = graph.nodes.find(item => item.id === id)
    return node ? imageVersions(node).map(version => ({ key: imageMergeVersionKey(id, version.id), nodeId: id, nodeTitle: imageName(node), versionId: version.id,
      assetId: version.attachment.assetId, name: version.attachment.name, current: currentImage(node)?.id === version.id })) : []
  })
}

export function imageMergeChoices(graph: EditableGraph, mode: 'same-name' | 'selection', ids: readonly string[] = [], preferredTarget?: string): ImageMergeChoice[] {
  if (mode === 'selection' && ids.length < 2) return []
  const candidates = graph.nodes.filter(node => node.role === 'image' && (!ids.length || ids.includes(node.id)))
  const groups = new Map<string, FlowNode[]>()
  for (const node of candidates) {
    const key = mode === 'selection' ? 'selection' : node.title.trim()
    if (!key) continue
    groups.set(key, [...groups.get(key) ?? [], node])
  }
  return [...groups].filter(([, items]) => items.length > 1).map(([key, items]) => {
    const target = items.find(node => node.id === preferredTarget) ?? items[0]
    return { key, nodeIds: items.map(node => node.id), targetId: target.id, currentKey: imageMergeVersionKey(target.id, currentImage(target)?.id ?? ''), enabled: true, fixedTarget: !!preferredTarget && mode === 'same-name' }
  })
}

function draftTexts(node: FlowNode) { return [node.input, node.instr, node.instructions, node.videoInputOverride ?? '', node.image?.prompt ?? ''] }
function ownsAsset(node: FlowNode, assetId: string) { return [...node.attachments ?? [], ...node.image?.references ?? []].some(item => item.assetId === assetId) }
function referencedNodes(text: string) { return [...text.matchAll(/\{\{(?:图片|任务)[:：]\s*([^:：{}]+?)\s*[:：][^{}]+\}\}/g)].map(match => match[1].trim()) }

export function imageMergeAffectedIds(graph: EditableGraph, participantIds: readonly string[]): string[] {
  const affected = new Set(participantIds)
  let changed = true
  while (changed) {
    changed = false
    for (const edge of graph.edges) if (edge.kind !== 'version' && affected.has(edge.from) && !affected.has(edge.to)) { affected.add(edge.to); changed = true }
    for (const node of graph.nodes) if (!affected.has(node.id) && (draftTexts(node).some(text => referencedNodes(text).some(id => affected.has(id))) || !!node.autoOutputFor && affected.has(node.autoOutputFor) || !!node.canvasActionFor && affected.has(node.canvasActionFor))) { affected.add(node.id); changed = true }
  }
  return [...affected]
}

// 仅在确认时计算；不在画布渲染或手势中扫描/序列化整个图。
export function imageMergeFingerprint(graph: EditableGraph, ids: readonly string[]): string {
  const selected = new Set(ids)
  return JSON.stringify({ nodes: graph.nodes.filter(node => selected.has(node.id)), edges: graph.edges.filter(edge => selected.has(edge.from) || selected.has(edge.to)), groups: graph.groups.filter(group => group.nodeIds.some(id => selected.has(id))) })
}

export function imageMergeSnapshotMatches(base: EditableGraph, live: EditableGraph, participantIds: readonly string[]): boolean {
  const expected = imageMergeAffectedIds(base, participantIds), actual = imageMergeAffectedIds(live, participantIds), ids = new Set(expected)
  return expected.length === actual.length && actual.every(id => ids.has(id)) && imageMergeFingerprint(base, expected) === imageMergeFingerprint(live, actual)
}

function assertParticipant(node: FlowNode | undefined): asserts node is FlowNode {
  if (!node || node.role !== 'image' || node.mediaDisplayOnly) throw new Error('参与合并的图片块已不存在或类型已变化，请重新选择。')
  const versions = imageVersions(node), current = currentImage(node)
  if (!current || !versions.length || !versions.some(version => version.id === current.id)) throw new Error(`图片块「${imageName(node)}」的当前图片不明确，请先采用一个版本。`)
  const seen = new Set<string>()
  for (const version of versions) {
    if (!version.id || seen.has(version.id) || version.attachment.kind !== 'img' || !version.attachment.assetId) throw new Error(`图片块「${imageName(node)}」的版本记录不完整，请刷新核对。`)
    seen.add(version.id)
  }
}

function edgeKey(edge: FlowEdge, nodes: ReadonlyMap<string, FlowNode>) {
  return JSON.stringify([edge.kind ?? '', edge.from, edge.to, edgePortId(nodes.get(edge.from)!, 'output', edge.fromPort), edgePortId(nodes.get(edge.to)!, 'input', edge.toPort)])
}

export function buildImageMergePlan(graph: EditableGraph, choices: readonly ImageMergeChoice[], makeId: () => string, limits: ImageMergeLimits = {}): ImageMergePlan {
  const enabled = choices.filter(choice => choice.enabled)
  if (!enabled.length) throw new Error('请至少选择一组图片。')
  const originals = new Map(graph.nodes.map(node => [node.id, node])), removed = new Map<string, string>(), participants = new Set<string>(), targets = new Map<string, FlowNode>(), requests: ApiImageMerge[] = []
  const allIds = new Set(graph.nodes.flatMap(node => imageVersions(node).map(version => version.id)))
  for (const choice of enabled) {
    if (choice.nodeIds.length < 2 || !choice.nodeIds.includes(choice.targetId)) throw new Error('请为每组选择一个保留的目标图片块。')
    const members = choice.nodeIds.map(id => originals.get(id))
    for (const member of members) { assertParticipant(member); if (participants.has(member.id)) throw new Error('同一个图片块不能同时属于两组合并。'); participants.add(member.id) }
    const target = originals.get(choice.targetId)!
    const versions = [...imageVersions(target)]
    let currentId = choice.currentKey === imageMergeVersionKey(target.id, currentImage(target)!.id) ? currentImage(target)!.id : ''
    const ownChoice = imageVersions(target).find(version => choice.currentKey === imageMergeVersionKey(target.id, version.id))
    if (ownChoice) currentId = ownChoice.id
    for (const source of members as FlowNode[]) {
      if (source.id === target.id) continue
      removed.set(source.id, target.id)
      const mapping: ApiImageMerge['versions'] = []
      for (const original of imageVersions(source)) {
        const id = makeId()
        if (!id || allIds.has(id)) throw new Error('无法建立独立的图片版本编号，请重新打开合并窗口。')
        allIds.add(id)
        versions.push({ ...structuredClone(original), id, source: 'asset' })
        mapping.push({ sourceVersionId: original.id, targetVersionId: id })
        if (choice.currentKey === imageMergeVersionKey(source.id, original.id)) currentId = id
      }
      requests.push({ sourceNodeId: source.id, targetNodeId: target.id, sourceCurrentId: currentImage(source)!.id, targetCurrentId: currentImage(target)!.id,
        sourceTitle: source.title, targetTitle: target.title, versions: mapping })
    }
    const current = versions.find(version => version.id === currentId)
    if (!current) throw new Error('请选择合并后明确采用的图片，不能默认使用第一张。')
    targets.set(target.id, { ...target, imageHistory: versions, imageCurrentId: current.id, attachments: [{ ...current.attachment }] })
  }
  const affectedIds = imageMergeAffectedIds(graph, [...participants]), byId = new Map(originals)
  for (const [id, target] of targets) byId.set(id, target)
  const portMap = new Map<string, string>()
  function remapPort(sourceId: string, direction: PortDirection, originalId?: string) {
    const targetId = removed.get(sourceId)
    if (!targetId) return originalId
    const source = originals.get(sourceId)!, target = byId.get(targetId)!, id = edgePortId(source, direction, originalId), key = JSON.stringify([sourceId, direction, id])
    if (portMap.has(key)) return portMap.get(key)
    const port = nodePorts(source, direction).find(item => item.id === id)
    if (!port) throw new Error(`图片块「${imageName(source)}」的连接点已失效，请先修复连线。`)
    const existing = nodePorts(target, direction), compatible = existing.find(item => item.id === id && item.name === port.name && (item.side ?? '') === (port.side ?? ''))
    let next: NodePort = compatible ?? { ...port }
    if (!compatible) {
      if (existing.length >= MAX_NODE_PORTS) throw new Error('合并后的连接点超过上限，请先整理连线。')
      if (existing.some(item => item.id === next.id)) { let index = 1; while (existing.some(item => item.id === `merge_${direction}_${index}`)) index++; next = { ...next, id: `merge_${direction}_${index}` } }
      byId.set(targetId, { ...target, [direction === 'input' ? 'inputs' : 'outputs']: [...existing, next] })
    }
    portMap.set(key, next.id); return next.id
  }
  const edges: FlowEdge[] = [], seenEdges = new Map<string, boolean>(), changedEdges: FlowEdge[] = []
  for (const edge of graph.edges) {
    const touched = removed.has(edge.from) || removed.has(edge.to)
    const next = touched ? { ...edge, from: removed.get(edge.from) ?? edge.from, to: removed.get(edge.to) ?? edge.to, fromPort: remapPort(edge.from, 'output', edge.fromPort), toPort: remapPort(edge.to, 'input', edge.toPort) } : edge
    if (touched && next.from === next.to) throw new Error('合并会产生自环，请先断开这些图片块之间的连线。')
    if (!byId.has(next.from) || !byId.has(next.to)) { if (touched) throw new Error('相关连线指向已删除任务，请先修复连线。'); edges.push(next); continue }
    const key = edgeKey(next, byId)
    if (seenEdges.has(key) && (touched || seenEdges.get(key))) continue
    if (!seenEdges.has(key)) seenEdges.set(key, touched)
    edges.push(next); if (touched && next.kind !== 'version') changedEdges.push(next)
  }
  for (const edge of changedEdges) if (wouldCycle(edges.filter(item => item !== edge && item.kind !== 'version'), edge.from, edge.to)) throw new Error('合并会形成循环依赖，请先调整相关连线。')
  function dynamicTarget(node: FlowNode, assetId: string): FlowNode | undefined {
    if (ownsAsset(node, assetId)) return
    const linked = graph.edges.filter(edge => edge.to === node.id && edge.kind !== 'version' && participants.has(edge.from)).map(edge => originals.get(edge.from)!)
    const matches = linked.filter(source => imageVersions(source).some(version => version.attachment.assetId === assetId)).map(source => removed.get(source.id) ?? source.id)
    const unique = [...new Set(matches)]
    if (unique.length > 1) throw new Error(`任务「${node.title}」的旧图片引用归属不明确，请重新插入引用。`)
    return unique.length ? byId.get(unique[0]) : undefined
  }
  function rewrite(node: FlowNode): FlowNode {
    const transform = (text: string) => text.replace(/\{\{(图片|任务)[:：]\s*([^:：{}]+?)\s*[:：][^{}]+?\}\}/g, (token, kind: string, id: string) => {
      const target = byId.get(removed.get(id.trim()) ?? '')
      return target ? imageNodeToken(target.id, imageName(target)).replace(/^\{\{图片:/, `{{${kind}:`) : token
    }).replace(/\{\{参考图[:：]\s*([^{}]+?)\s*\}\}/g, (token, assetId: string) => {
      const target = dynamicTarget(node, assetId.trim())
      return target ? imageNodeToken(target.id, imageName(target)) : token
    })
    let next = node
    for (const key of ['input', 'instr', 'instructions', 'videoInputOverride'] as const) if (typeof node[key] === 'string') { const value = transform(node[key]); if (value !== node[key]) next = { ...next, [key]: value } }
    if (node.image?.prompt != null) { const prompt = transform(node.image.prompt); if (prompt !== node.image.prompt) next = { ...next, image: { ...node.image, prompt } } }
    if (node.video) for (const key of ['firstFrameAssetId', 'lastFrameAssetId'] as const) {
      const old = node.video[key], target = old ? dynamicTarget(node, old) : undefined, assetId = target && currentImage(target)?.attachment.assetId
      if (assetId && assetId !== old) next = { ...next, video: { ...next.video, [key]: assetId } }
    }
    for (const key of ['autoOutputFor', 'canvasActionFor'] as const) if (node[key] && removed.has(node[key])) next = { ...next, [key]: removed.get(node[key]) }
    return next
  }
  const nodes = graph.nodes.filter(node => !removed.has(node.id)).map(node => rewrite(byId.get(node.id)!)), groups = pruneGroups(graph.groups, new Set(nodes.map(node => node.id)))
  for (const id of affectedIds) {
    const node = nodes.find(item => item.id === id)
    if (!node) continue
    if (node.role === 'image') { const error = imageReferenceError(collectImageReferences(node, nodes, edges), limits.imageLimits?.(node)); if (error) throw new Error(`任务「${imageName(node)}」：${error}`) }
    if (node.role === 'video') {
      const model = limits.videoModels?.find(item => item.ref === node.model), refs = collectVideoReferences(node.id, nodes, edges), mode = currentVideoMode(model, node.video ?? {}), policy = videoReferenceLimits(model)
      if (refs.length > (mode?.imageMax ?? policy.count)) throw new Error(`任务「${node.title}」的参考图超过当前模型上限。`)
      if (refs.some(ref => (ref.size ?? 0) > policy.bytes)) throw new Error(`任务「${node.title}」的单张参考图超过当前模型上限。`)
    }
  }
  return { graph: { nodes, edges, groups }, requests, participantIds: [...participants], affectedIds, targetIds: [...targets.keys()], removedIds: [...removed.keys()] }
}

// 原映射保留供同会话撤销/重做；只有本次保存真正删除来源并保留复制版本时才发送。
export function pendingImageMerges(requests: readonly ApiImageMerge[], graph: EditableGraph, savedNodes: readonly FlowNode[]): ApiImageMerge[] {
  const saved = new Set(savedNodes.map(node => node.id)), live = new Map(graph.nodes.map(node => [node.id, node]))
  return requests.filter(request => saved.has(request.sourceNodeId) && !live.has(request.sourceNodeId) && request.versions.every(version => live.get(request.targetNodeId)?.imageHistory?.some(item => item.id === version.targetVersionId && item.source === 'asset')))
}

// 排队时基线可能尚未收到 undo 保存回执；只能补本次确认的原令牌，不能借源的新版本。
export function imageMergeSourceVersions(requests: readonly ApiImageMerge[], recorded: readonly RecordedImageMerge[]): Record<string, string> {
  return Object.fromEntries(requests.map(request => {
    const entry = recorded.find(item => item.request === request)
    if (!entry?.sourceRevision) throw new Error('来源图片的保存版本无法确认，请保留草稿并重新核对。')
    return [request.sourceNodeId, entry.sourceRevision]
  }))
}
