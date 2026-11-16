import type { ApiVideoModel, ApiVideoSubmissionRequest } from '../../../api/workflow'
import type { FlowEdge, FlowNode, NodeRun } from './types'
import type { RunCheck, RunIssue } from './runPreflight'
import { assembleEffectiveInput } from './nodeViews'
import { hasVideoInputOverride } from './taskInput'
import { collectVideoReferences, currentVideoMode, videoParameterError, videoReferenceError, videoPromptLengthError } from './videoModes'
import type { VideoReference } from './videoModes'
import { composerMedia } from './composerMedia'
import { isCanvasVideoModel } from './videoExecutionAdapters'
import { canvasVideoMediaError } from './canvasVideoReferences'
import { REMOVED_MOCK_VIDEO_NOTICE } from './videoModels'
import { nodeTaskDraft as videoSubmissionDraft } from './nodeTaskDraft'
import { currentImage } from './imageTask'
export { nodeTaskDraft as videoSubmissionDraft } from './nodeTaskDraft'

export interface VideoInputIndex {
  nodes: ReadonlyMap<string, FlowNode>
  incoming: ReadonlyMap<string, FlowEdge[]>
  results: ReadonlyMap<string, { node: FlowNode; state: NodeRun }>
}
export interface IndependentVideoInput {
  node?: FlowNode
  nodes: FlowNode[]
  edges: FlowEdge[]
  states: Record<string, NodeRun>
  issues: RunIssue[]
  expanded: ReadonlySet<string>
}

// 图改变时建立查找表；发送时沿真实输入查找，不扫描无关任务或运行全图检查。
export function createVideoInputIndex(nodes: FlowNode[], edges: FlowEdge[]): VideoInputIndex {
  const incoming = new Map<string, FlowEdge[]>(), results = new Map<string, { node: FlowNode; state: NodeRun }>()
  for (const edge of edges) {
    if (edge.kind === 'version') continue
    const entries = incoming.get(edge.to) ?? []
    entries.push(edge); incoming.set(edge.to, entries)
  }
  for (const node of nodes) for (const result of node.resultHistory ?? []) {
    if (!results.has(result.id)) results.set(result.id, { node, state: result.state })
  }
  return { nodes: new Map(nodes.map(node => [node.id, node])), incoming, results }
}

export function independentVideoInput(nodeId: string, index: VideoInputIndex, live: Record<string, NodeRun>): IndependentVideoInput {
  const node = index.nodes.get(nodeId), nodes = new Map<string, FlowNode>(), states: Record<string, NodeRun> = {}, edges: FlowEdge[] = [], issues: RunIssue[] = []
  const visiting = new Set<string>(), visited = new Set<string>(), expanded = new Set<string>()
  const add = (id: string, message: string) => issues.push({ nodeId: id, title: index.nodes.get(id)?.title || '当前任务', message, category: '输入' })
  function visit(id: string, root = false) {
    if (visiting.has(id)) { add(id, '此任务的输入存在循环依赖，请检查相关连线。'); return }
    if (visited.has(id)) return
    const current = index.nodes.get(id)
    if (!current) { add(nodeId, '此任务引用的上游已被删除，请检查相关连线。'); return }
    if (nodes.size >= 256) { add(nodeId, '此任务关联的输入过多，请简化相关连线。'); return }
    nodes.set(id, current); visiting.add(id)
    const selected = current.resultCurrentId ? index.results.get(current.resultCurrentId) : undefined
    const snapshot = selected?.state ?? (!current.resultCurrentId ? current.resultHistory?.at(-1)?.state : undefined)
    const state = snapshot && (!snapshot.outputTruncated || live[id]?.status !== 'done' || live[id]?.generationId !== snapshot.generationId) ? snapshot : live[id]
    if (state) states[id] = state
    if (selected) nodes.set(selected.node.id, selected.node)
    // 已采用的生成结果是输入边界；其历史上游不参与本次提交。
    const passthrough = !root && current.io && !current.resultCurrentId && !current.mediaDisplayOnly && current.role !== 'image'
    const automaticOwner = !root && !current.resultCurrentId && current.autoOutputFor
    const traverse = root || (passthrough && !automaticOwner)
    if (automaticOwner) {
      visit(automaticOwner)
      if (states[automaticOwner]) states[id] = states[automaticOwner]
      if (states[id]?.status !== 'done') add(nodeId, `上游「${current.title || current.id}」尚未完成，请先完成该任务。`)
    }
    if (traverse) expanded.add(id)
    if (traverse) for (const edge of index.incoming.get(id) ?? []) {
      edges.push(edge)
      const source = index.nodes.get(edge.from)
      if (!source) { add(id, '此任务的输入连线指向已删除的任务，请重新连接。'); continue }
      const media = source.role === 'image' || source.mediaDisplayOnly
      if (root && hasVideoInputOverride(current) && !media) { nodes.set(source.id, source); continue }
      visit(source.id)
      const reusable = states[source.id]
      if (!media && !source.io && reusable?.status !== 'done') add(nodeId, `上游「${source.title || source.id}」尚未完成，请先完成该任务。`)
    }
    if (passthrough && !automaticOwner) {
      const upstream = new Map<string, string[]>()
      for (const edge of edges) upstream.set(edge.to, [...upstream.get(edge.to) ?? [], edge.from])
      states[id] = { status: 'done', output: assembleEffectiveInput(current, nodes, upstream, states), tokens: 0, durationMs: 0 }
    }
    visiting.delete(id); visited.add(id)
  }
  if (!node || node.role !== 'video' || node.mediaDisplayOnly) add(nodeId, '要生成的视频任务已被删除或类型已变化，请重新选择。')
  else visit(nodeId, true)
  if (node) {
    const textIds = (index.incoming.get(node.id) ?? []).map(edge => edge.from).filter(id => index.nodes.get(id)?.role !== 'image' && !index.nodes.get(id)?.mediaDisplayOnly)
    const body = hasVideoInputOverride(node) ? node.videoInputOverride! : textIds.length ? textIds.map(id => states[id]?.output ?? '').join('\n\n') : node.input || node.instr
    // 旧视频协议允许直接用节点ID引用未连线图片；只读取该图片，不运行其历史上游。
    for (const text of [node.instructions, node.instr, body]) for (const match of (text ?? '').matchAll(/\{\{图片:\s*([^:：{}]+?)\s*:\s*([^{}]+?)\s*\}\}/g)) {
      const source = index.nodes.get(match[1].trim())
      if (source) nodes.set(source.id, source)
      else add(nodeId, `引用图片「${match[2].trim()}」的任务不存在，请重新插入引用。`)
    }
  }
  if (nodes.size > 256) add(nodeId, '此任务关联的输入过多，请简化相关连线。')
  return { node, nodes: [...nodes.values()], edges, states, issues, expanded }
}

function effectiveVideoReferenceText(input: IndependentVideoInput) {
  if (!input.node) return ''
  const byId = new Map(input.nodes.map(node => [node.id, node])), upstream = new Map<string, string[]>()
  for (const edge of input.edges) upstream.set(edge.to, [...upstream.get(edge.to) ?? [], edge.from])
  return [input.node.instructions, input.node.instr, assembleEffectiveInput(input.node, byId, upstream, input.states)].join('\n\n')
}

export function independentVideoReferences(input: IndependentVideoInput): VideoReference[] {
  if (!input.node) return []
  const refs = collectVideoReferences(input.node.id, input.nodes, input.edges), seen = new Set(refs.map(ref => ref.assetId))
  for (const match of effectiveVideoReferenceText(input).matchAll(/\{\{图片:\s*([^:：{}]+?)\s*:\s*([^{}]+?)\s*\}\}/g)) {
    const source = input.nodes.find(node => node.id === match[1].trim())
    if (!source) continue
    const candidate = collectVideoReferences(source.id, [source], []).find(ref => source.role === 'image' || ref.name === match[2].trim())
    if (candidate && !seen.has(candidate.assetId)) { seen.add(candidate.assetId); refs.push({ ...candidate, own: false, source: source.title, sourceNodeId: source.id }) }
  }
  return refs
}

export function checkIndependentVideo(input: IndependentVideoInput, models: ApiVideoModel[]): RunCheck {
  const node = input.node, issues = [...input.issues]
  const add = (message: string, category: string) => { if (message && !issues.some(issue => issue.message === message)) issues.push({ nodeId: node?.id ?? '', title: node?.title || '当前任务', message, category }) }
  if (node) {
    const model = models.find(item => item.ref === node.model)
    if (node.model === 'mock' || model?.protocol.toLowerCase() === 'mock') add(REMOVED_MOCK_VIDEO_NOTICE, '模型')
    else if (!node.model) add('请先为此任务选择视频模型。', '模型')
    else if (!model) add('视频模型不存在，请重新选择。', '模型')
    else if (model.ready === false) add('当前模型暂不可用，请重新选择模型或联系本站客服。', '模型')
    if (model && model.protocol !== 'mock') {
      const mode = currentVideoMode(model, node.video ?? {}), refs = independentVideoReferences(input)
      const media = composerMedia(node.id, input.nodes, input.edges, refs, 'all')
      add(videoParameterError(model, node.video ?? {}), '参数')
      add(videoReferenceError(mode, node.video ?? {}, refs), '参考图')
      if (isCanvasVideoModel(model)) add(canvasVideoMediaError(model, mode, [...refs, ...media.extras]), '参考素材')
      if (model.referenceReady === false && (refs.length || media.extras.length)) add('请管理员配置素材公网 HTTPS 地址后再使用参考素材。', '参考素材')
      if (model.protocol === 'autodl-minimax-h3' && media.extras.length) add('当前 H3 模型不支持音视频参考素材，请移除相关素材或更换模型。', '参考素材')
      const byId = new Map(input.nodes.map(source => [source.id, source]))
      const upstream = new Map<string, string[]>()
      for (const edge of input.edges) upstream.set(edge.to, [...upstream.get(edge.to) ?? [], edge.from])
      const textIds = (upstream.get(node.id) ?? []).filter(id => byId.get(id)?.role !== 'image' && !byId.get(id)?.mediaDisplayOnly)
      const known = hasVideoInputOverride(node) || !textIds.length || textIds.every(id => input.states[id]?.status === 'done' && !input.states[id]?.outputTruncated)
      if (known) {
        const text = assembleEffectiveInput(node, byId, upstream, input.states), referenceText = effectiveVideoReferenceText(input)
        if (!text.trim()) add('视频提示词为空，请填写输入内容。', '输入')
        if (isCanvasVideoModel(model)) add(videoPromptLengthError(text, model, node.video ?? {}), '输入')
        for (const match of referenceText.matchAll(/\{\{参考图:([^}]+)\}\}/g)) if (!refs.some(ref => ref.assetId === match[1] || ref.previousAssetIds?.includes(match[1]))) add('输入引用的参考图已不在本次素材中，请重新选择图片。', '引用')
        for (const match of referenceText.matchAll(/\{\{图片:([^:}]+):([^}]+)\}\}/g)) {
          const source = byId.get(match[1])
          if (!source || !(source.role === 'image' ? currentImage(source) : (source.attachments ?? []).some(item => item.kind === 'img' && item.name === match[2]))) add(`引用图片「${match[2]}」不存在或尚未明确采用版本，请重新选择图片。`, '引用')
        }
        const attachments = [...node.attachments ?? [], ...media.extras]
        for (const match of referenceText.matchAll(/\{\{附件:([^}]+)\}\}/g)) {
          const matches = attachments.filter(attachment => attachment.name === match[1])
          if (!matches.length) add(`本任务附件「${match[1]}」不存在，请重新添加。`, '引用')
          else if (matches.length > 1) add(`附件「${match[1]}」对应多个素材，请通过参考图菜单按图片重新引用。`, '引用')
        }
      }
    }
  }
  return { intent: { from: node?.id ?? '', mode: 'single' }, issues, count: node ? 1 : 0, videoCount: node ? 1 : 0 }
}

export function videoSubmissionRequest(submissionId: string, input: IndependentVideoInput): ApiVideoSubmissionRequest {
  if (!input.node) throw new Error('要生成的视频任务不存在。')
  return { submissionId, node: videoSubmissionDraft(input.node), baseRevision: input.node.taskRevision,
    inputs: input.nodes.filter(source => source.id !== input.node!.id).map(node => ({ node: videoSubmissionDraft(node), baseRevision: node.taskRevision,
      ...(input.expanded.has(node.id) ? { incoming: input.edges.filter(edge => edge.to === node.id).map(edge => ({ ...edge })) } : {}) })),
    edges: input.edges.filter(edge => edge.to === input.node!.id).map(edge => ({ ...edge })) }
}
