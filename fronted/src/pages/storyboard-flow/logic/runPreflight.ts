import type { ApiModel, ApiVideoModel } from '../../../api/workflow'
import { generationError } from '../../../utils/siteErrors'
import type { FlowEdge, FlowNode, NodeRun } from './types'
import { executionNodeIds } from './runScope'
import { upstreamNodeIndex } from './nodePorts'
import { assembleEffectiveInput } from './nodeViews'
import { currentVideoMode, collectVideoReferences, videoParameterError, videoReferenceError, videoPromptLengthError } from './videoModes'
import { videoRunIssue } from './videoModels'
import { selectedResultState } from './nodeResultSelection'
import { isCanvasVideoModel } from './videoExecutionAdapters'
import { canvasVideoMediaError } from './canvasVideoReferences'
import { composerMedia } from './composerMedia'
import { currentImage } from './imageTask'

export interface RunIntent { retryRunId?: string; from: string; mode: 'single' | 'downstream' }
export interface RunIssue { nodeId: string; title: string; message: string; category: string }
export interface RunCheck { intent: RunIntent; issues: RunIssue[]; count: number; videoCount: number; refreshing?: boolean; feedback?: string }
export function checkWorkflow(nodes: FlowNode[], edges: FlowEdge[], states: Record<string, NodeRun>, models: ApiModel[], videoModels: ApiVideoModel[], intent: RunIntent): RunCheck {
  // 仅校验本次明确选择的任务执行范围。
  const execute = executionNodeIds(nodes, edges, intent.from, intent.mode)
  const byId = new Map(nodes.map(node => [node.id, node])), upstream = upstreamNodeIndex(edges)
  // Explicit result selection controls downstream reuse; a historical preview
  // alone must not make a failed upstream executable.
  const reusableStates = Object.fromEntries(nodes.map(node => [node.id, selectedResultState(node, nodes) ?? states[node.id]]))
  const issues: RunIssue[] = []
  const add = (nodeId: string, message: string, category: string) => {
    if (!issues.some(issue => issue.nodeId === nodeId && issue.message === message)) issues.push({ nodeId, title: byId.get(nodeId)?.title || '画布', message, category })
  }
  if (!nodes.length) add('', '请先添加任务块。', '画布')
  if (intent.from && !byId.has(intent.from)) add('', '要运行的任务已被删除，请重新选择。', '范围')
  const degree = new Map(nodes.map(node => [node.id, 0])), children = new Map<string, string[]>()
  for (const edge of edges) {
    if (!byId.has(edge.from) || !byId.has(edge.to)) { add(byId.has(edge.from) ? edge.from : edge.to, '连线指向不存在的任务，请删除该连线。', '连线'); continue }
    degree.set(edge.to, (degree.get(edge.to) ?? 0) + 1)
    children.set(edge.from, [...(children.get(edge.from) ?? []), edge.to])
  }
  const queue = [...degree].filter(([, count]) => count === 0).map(([id]) => id)
  for (let i = 0; i < queue.length; i++) for (const id of children.get(queue[i]) ?? []) { const count = degree.get(id)! - 1; degree.set(id, count); if (!count) queue.push(id) }
  if (queue.length !== nodes.length) for (const [id, count] of degree) if (count > 0) add(id, '连线存在循环依赖，请检查此任务的输入和输出连线。', '连线')
  for (const node of nodes) {
    if (!execute.has(node.id)) continue
    const sources = upstream.get(node.id) ?? []
    for (const source of sources) if (!execute.has(source) && reusableStates[source]?.status !== 'done' && !((byId.get(source)?.role === 'image' || byId.get(source)?.mediaDisplayOnly) && byId.get(source)?.attachments?.length)) add(node.id, `上游「${byId.get(source)?.title ?? source}」尚未完成，请先运行该任务。`, '上游')
    const input = assembleEffectiveInput(node, byId, upstream, states)
    const knownInput = !sources.length || typeof node.videoInputOverride === 'string' || sources.every(id => !execute.has(id) && !reusableStates[id]?.outputTruncated)
    if (node.role === 'video') {
      const model = videoModels.find(item => item.ref === node.model)
      const primary = videoRunIssue([node], [], videoModels, node.id, 'single')
      if (!model || !node.model || model.ready === false || model.protocol === 'mock') { if (primary) add(node.id, primary.message, '模型') }
      if (model && model.protocol !== 'mock') {
        if (isCanvasVideoModel(model)) {
          const refs = collectVideoReferences(node.id, nodes, edges)
          const media = composerMedia(node.id, nodes, edges, refs, 'all')
          const mediaError = canvasVideoMediaError(model, currentVideoMode(model, node.video ?? {}), [...refs, ...media.extras])
          if (mediaError) add(node.id, mediaError, '参考素材')
          if (knownInput) {
            const lengthError = videoPromptLengthError(input, model, node.video ?? {})
            if (lengthError) add(node.id, lengthError, '输入')
          }
        }
        const parameterError = videoParameterError(model, node.video ?? {})
        if (parameterError) add(node.id, parameterError, '参数')
        const refs = collectVideoReferences(node.id, nodes, edges)
        const linkedMedia = sources.flatMap(id => byId.get(id)?.mediaDisplayOnly ? byId.get(id)?.attachments ?? [] : [])
        if (linkedMedia.length && model.protocol === 'autodl-minimax-h3') add(node.id, '当前 H3 模型不支持连线的音视频参考素材，请更换模型或断开连线。', '附件')
        if (linkedMedia.length && model.referenceReady === false) add(node.id, '请管理员配置素材公网 HTTPS 地址后再使用音视频参考。', '附件')
        const referenceError = videoReferenceError(currentVideoMode(model, node.video ?? {}), node.video ?? {}, refs)
        if (referenceError) add(node.id, referenceError, '参考图')
        if (model.referenceReady === false && (refs.length || node.attachments?.some(a => a.kind === 'audio' || a.kind === 'video'))) add(node.id, '请管理员配置素材公网 HTTPS 地址后再使用参考素材。', '附件')
        if (model.protocol === 'autodl-minimax-h3' && (node.attachments ?? []).some(item => item.kind === 'audio')) add(node.id, '当前 H3 模型不支持参考音频，请移除音频附件。', '附件')
      }
      if (knownInput && !input.trim()) add(node.id, '视频提示词为空，请填写输入内容。', '输入')
    } else if (!node.io && node.role !== 'image' && node.role !== 'input' && node.role !== 'output') {
      if (node.model && (node.model === 'mock' || !models.some(model => model.ref === node.model))) add(node.id, '文本模型已失效，请重新选择模型。', '模型')
      if (!node.model && !models.length) add(node.id, '尚无可用的文本模型，请先配置模型。', '模型')
    }
    if (node.role === 'image' && !currentImage(node)) {
      const generation = node.imageGeneration
      if (node.imageHistory?.length) add(node.id, '图片有多个版本或采用项已失效，请先明确采用一张图片。', '图片版本')
      else if (generation?.status === 'running' && generation.paused) add(node.id, '图片任务已暂停，请打开任务并继续原任务。', '已暂停')
      else if (generation?.status === 'running') add(node.id, '图片正在生成，请等待完成后重新检查。', '生成中')
      else if (generation?.status === 'failed') add(node.id, generationError(generation.error || '图片生成失败'), '生成失败')
      else if (node.imageDisplayOnly) add(node.id, '图片素材尚未添加，请定位任务添加图片。', '图片素材')
      else add(node.id, '此图片任务尚未生成图片。请定位任务，选择图片模型并点击生成；重新检查只刷新状态，不会启动生图。', '待生成')
    }
    if (!knownInput) continue
    const refs = collectVideoReferences(node.id, nodes, edges)
    for (const match of input.matchAll(/\{\{参考图:([^}]+)\}\}/g)) if (!refs.some(item => item.assetId === match[1] || item.previousAssetIds?.includes(match[1]))) add(node.id, `输入引用的参考图已不在附件中（${match[1]}），请重新选择图片。`, '引用')
    for (const match of input.matchAll(/\{\{图片:([^:}]+):([^}]+)\}\}/g)) {
      const source = byId.get(match[1])
      if (!source || !(source.role === 'image' ? currentImage(source) : (source.attachments ?? []).some(item => item.kind === 'img' && item.name === match[2]))) add(node.id, `引用图片「${match[2]}」不存在或尚未明确采用版本，请重新选择图片。`, '引用')
    }
    const model = node.role === 'video' ? videoModels.find(item => item.ref === node.model) : undefined
    const referenceAttachments = isCanvasVideoModel(model)
      ? [...new Map([...(node.attachments ?? []), ...composerMedia(node.id, nodes, edges, refs, 'all').extras].map(item => [item.assetId, item])).values()]
      : node.attachments ?? []
    for (const match of input.matchAll(/\{\{附件:([^}]+)\}\}/g)) {
      const matches = referenceAttachments.filter(item => item.name === match[1])
      if (!matches.length) add(node.id, `本任务附件「${match[1]}」不存在，请重新添加。`, '引用')
      else if (matches.length > 1) add(node.id, `附件「${match[1]}」对应多个素材，请通过参考图菜单按图片重新引用。`, '引用')
    }
  }
  return { intent, issues, count: nodes.filter(node => execute.has(node.id)).length, videoCount: nodes.filter(node => execute.has(node.id) && node.role === 'video').length }
}
