import type { AgentCall } from '../../../../api/agent'
import type { CanvasSearchEntry } from '../canvasSearch'
import { searchCanvas } from '../canvasSearch'
import { standaloneInput } from '../taskInput'
import { generationError } from '../../../../utils/siteErrors'
import { imageErrorCode, imageErrorMessage } from '../../../../utils/imageErrors'
import { canvasNodeSummary, summarizeCanvas, type CanvasAgentSnapshot } from './canvasContext'
import { executeCanvasHelp } from './canvasHelp'

export interface CanvasReadHost { snapshot: () => CanvasAgentSnapshot; scope: () => string; searchIndex: () => Promise<CanvasSearchEntry[]> }
function id(value: unknown): string { if (typeof value !== 'string' || !value || value.length > 128) throw new Error('任务编号不合法'); return value }
function boundedResult(value: Record<string, unknown>) { if (new TextEncoder().encode(JSON.stringify(value)).byteLength > 65536) throw new Error('读取结果超过64KB，请减少任务数'); return value }
export async function executeCanvasRead(call: AgentCall, host: CanvasReadHost): Promise<Record<string, unknown>> {
  if (call.name === 'docs.search') return executeCanvasHelp(call)
  const scope = host.scope(), snapshot = host.snapshot(), args = call.arguments
  if (!args || Array.isArray(args) || typeof args !== 'object') throw new Error('工具参数不合法')
  if (call.name === 'canvas.summary') return boundedResult(summarizeCanvas(snapshot))
  if (call.name === 'canvas.node_status') {
    const nodeId = id(args.id), node = snapshot.graph.nodes.find(item => item.id === nodeId), state = snapshot.states[nodeId]
    const summary = canvasNodeSummary(snapshot, nodeId), code = imageErrorCode(node?.imageGeneration?.error, node?.imageGeneration?.errorCode)
    return { ...summary, error: code ? imageErrorMessage(code) : generationError(state?.error || node?.imageGeneration?.error) }
  }
  if (call.name === 'canvas.find_nodes') {
    if (typeof args.query !== 'string' || !args.query.trim() || args.query.length > 500) throw new Error('搜索词不合法')
    const index = await host.searchIndex(); if (host.scope() !== scope) throw new Error('画布已切换，此工具作废')
    const matches = searchCanvas(index, args.query)
    return boundedResult({ total: matches.length, nodes: matches.slice(0, 50).map(match => ({ ...match, ...canvasNodeSummary(snapshot, match.id) })) })
  }
  if (call.name === 'canvas.read_nodes') {
    if (!Array.isArray(args.ids) || !args.ids.length || args.ids.length > 20) throw new Error('一次只能读取1～20个任务')
    const ids = args.ids.map(id); ids.forEach(nodeId => canvasNodeSummary(snapshot, nodeId))
    const index = await host.searchIndex(); if (host.scope() !== scope) throw new Error('画布已切换，此工具作废')
    // 索引与用户搜索共用完整正文水合，不发送素材、地址、历史或未请求任务的正文。
    return boundedResult({ nodes: ids.map(nodeId => {
      const node = snapshot.graph.nodes.find(item => item.id === nodeId)!, entry = index.find(item => item.id === nodeId)
      return { ...canvasNodeSummary(snapshot, nodeId), text: node.role === 'video' ? node.videoInputOverride ?? standaloneInput(node) : node.role === 'image' ? node.image?.prompt ?? standaloneInput(node) : standaloneInput(node), instructions: node.instructions, fields: entry?.fields.map(field => ({ label: field.label, text: field.text })) ?? [], params: node.role === 'video' ? { aspectRatio: node.video?.aspectRatio, durationSec: node.video?.durationSec, resolution: node.video?.resolution, mode: node.video?.mode, seed: node.video?.seed } : node.role === 'image' ? { aspectRatio: node.image?.aspectRatio, resolution: node.image?.resolution, quality: node.image?.quality } : undefined }
    }) })
  }
  throw new Error('当前页面没有注册该工具')
}
