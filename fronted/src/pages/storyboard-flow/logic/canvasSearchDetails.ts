import { fetchRunOutputs, getWorkflow } from '../../../api/workflow'
import type { FlowNode, NodeRun } from './types'
import { buildCanvasSearchIndex, canvasSearchDetailSources, type CanvasSearchEntry, type CanvasSearchDetailSource } from './canvasSearch'

const pendingWorkflows = new Map<string, ReturnType<typeof getWorkflow>>()
function readWorkflow(workflowId: string) {
  let request = pendingWorkflows.get(workflowId)
  if (!request) {
    request = getWorkflow(workflowId, true).finally(() => pendingWorkflows.delete(workflowId))
    pendingWorkflows.set(workflowId, request)
  }
  return request
}

function completeState(source: CanvasSearchDetailSource, full: NodeRun | undefined): NodeRun {
  if (!full || full.outputTruncated || typeof full.output !== 'string') throw new Error('部分任务的完整提示词暂不可用，请重试')
  if (source.edited || (source.state.generationId && full.generationId !== source.state.generationId)
    || (source.state.outputAssetId && full.outputAssetId !== source.state.outputAssetId)
    || !full.output.startsWith(source.state.output)) {
    throw new Error('任务内容已变化，请重新搜索或刷新画布')
  }
  // Only hydrate text. Keep the local task state/snapshots and all canvas drafts intact.
  return { ...source.state, output: full.output, outputTruncated: false }
}

/** Read-only hydration of the exact upstream results used by this canvas snapshot. */
export async function loadCanvasSearchIndex(
  workflowId: string,
  nodes: readonly FlowNode[],
  nodeById: Map<string, FlowNode>,
  upstreamIdsByNode: Map<string, string[]>,
  runStates: Record<string, NodeRun>,
  runId: string,
): Promise<CanvasSearchEntry[]> {
  const sources = new Map<string, CanvasSearchDetailSource>()
  for (const node of nodes) for (const source of canvasSearchDetailSources(node, nodeById, upstreamIdsByNode, runStates)) {
    sources.set(source.resultId ? JSON.stringify(['history', source.historyOwnerId, source.resultId]) : JSON.stringify(['run', source.nodeId]), source)
  }
  if (!sources.size) return buildCanvasSearchIndex(nodes, nodeById, upstreamIdsByNode, runStates)
  const histories = [...sources.values()].filter(source => source.resultId)
  const running = [...sources.values()].filter(source => !source.resultId)
  if (!workflowId || (running.length && !runId)) throw new Error('无法读取完整提示词，请刷新画布后重试')
  const [detail, fullStates] = await Promise.all([
    histories.length ? readWorkflow(workflowId) : undefined,
    (async () => {
      const states: Record<string, NodeRun> = {}
      // The outputs endpoint accepts at most 2,000 IDs. Shared upstreams are read once.
      for (let start = 0; start < running.length; start += 2000) {
        Object.assign(states, await fetchRunOutputs(workflowId, runId, running.slice(start, start + 2000).map(source => source.nodeId)))
      }
      return states
    })(),
  ])
  const replacements = new Map<string, Map<string, NodeRun>>()
  for (const source of histories) {
    const stored = detail?.workflow.nodes.find(node => node.id === source.historyOwnerId)?.resultHistory?.find(item => item.id === source.resultId)
    if (!stored || (source.resultRunId && stored.runId !== source.resultRunId)) throw new Error('当前采用版本的完整提示词暂不可用，请重试')
    const state = completeState(source, stored.state)
    const owner = replacements.get(source.historyOwnerId!) ?? new Map<string, NodeRun>()
    owner.set(source.resultId!, state)
    replacements.set(source.historyOwnerId!, owner)
  }
  const completeNodes = nodes.map(node => {
    const replacementsForNode = replacements.get(node.id)
    return replacementsForNode ? { ...node, resultHistory: node.resultHistory?.map(result => {
      const state = replacementsForNode.get(result.id)
      return state ? { ...result, state } : result
    }) } : node
  })
  const completeStates = { ...runStates }
  for (const source of running) completeStates[source.nodeId] = completeState(source, fullStates[source.nodeId])
  const index = buildCanvasSearchIndex(completeNodes, new Map(completeNodes.map(node => [node.id, node])), upstreamIdsByNode, completeStates)
  if (index.some(entry => entry.needsDetails)) throw new Error('部分任务的完整提示词尚未读取完成，请重试')
  return index
}
