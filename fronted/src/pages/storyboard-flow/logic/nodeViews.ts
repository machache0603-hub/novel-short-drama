import { currentTextResult } from './resultTextEditing'
import { generationError } from '../../../utils/siteErrors'
import { canvasFailureMessage, isCanvasReviewFailure } from './canvasFailure'
import { imageNodeFeedback } from './imageTaskFeedback'
import { selectedResultIndex, selectedResultState } from './nodeResultSelection'
import { assetRawUrl, assetPreviewUrl } from '../../../api/asset'
import { fmtDuration, fmtTokens, imageNodeSize, type Size } from './graph'
import { STATE_TEXT } from './library'
import { mediaEmptyText, mediaNotice, nodeMediaItems, videoPreviewState } from './nodeMedia'
import { nodePortViews, portConnections } from './nodePorts'
import type { FlowEdge, FlowNode, NodeRun, NodeView, RunStatus } from './types'
import { canEditConnectedText, hasVideoInputOverride, standaloneInput } from './taskInput'
import { upstreamTextReferences } from './upstreamTextReferences'
import { imageGenerationProgress } from './imageGenerationProgress'
import { currentImage } from './imageTask'
import { videoGenerationProgress, videoPauseReason, videoTaskPaused } from './videoGenerationProgress'
import { canvasVideoPaused, isCanvasVideoRun } from './videoExecutionAdapters'
import type { VideoRunView } from './videoRunsState'
import type { TaskCardMessage } from './taskCardFeedback'
import { imageSubjectBadge } from './imageSubjects'

// 当前提交的核对提示不能继承旧运行的停止、恢复或审核重试动作。
export function withVideoSubmissionFeedback(node: NodeView, submissionFeedback?: TaskCardMessage): NodeView {
  const pending = node.role === 'video' && (node.videoSubmitting || submissionFeedback?.label === '提交待核对')
  return { ...node, submissionFeedback, ...(pending ? { videoPaused: false, videoReviewRejected: false,
    videoRetryRunId: undefined, videoStopLabel: undefined, videoResumeRunId: undefined } : {}) }
}

function compactPreview(text: string, max = 180): string {
  // 只清理有限长度的头部,避免画布每次渲染都扫描数万字的完整提示词。
  const sample = text.slice(0, Math.max(max * 4, 320))
  const value = sample.replace(/\s+/g, ' ').trim()
  if (text.length <= sample.length && value.length <= max) return value
  return `${value.slice(0, max)}…`
}

function statusClsOf(status: string): NodeView['statusCls'] {
  switch (status) {
    case 'queued':
      return 'stQueued'
    case 'running':
      return 'stRunning'
    case 'done':
      return 'stDone'
    case 'failed':
      return 'stFailed'
    default:
      return 'stIdle'
  }
}

export function assembleAutomaticInput(node: FlowNode, nodeById: Map<string, FlowNode>, upstreamIdsByNode: Map<string, string[]>, runStates: Record<string, NodeRun>, limit = Infinity, resultIndex?: ReadonlyMap<string, NodeRun>): string {
  const upstreamIds = (upstreamIdsByNode.get(node.id) ?? []).filter(id => nodeById.get(id)?.role !== 'image' && !nodeById.get(id)?.mediaDisplayOnly)
  if (!upstreamIds.length) return standaloneInput(node).slice(0, limit)
  let text = ''
  for (const upstreamId of new Set(upstreamIds)) {
    if (text.length >= limit) break
    if (!nodeById.has(upstreamId)) continue
    const source = nodeById.get(upstreamId)!
    const selected = resultIndex ? resultIndex.get(source.resultCurrentId ?? '') : selectedResultState(source, nodeById.values())
    const output = source.mediaDisplayOnly ? `【素材】${source.attachments?.[0]?.name ?? ''}` : source.role === 'image' ? (source.attachments?.[0] ? `【图片】${source.attachments[0].name}` : '') : (selected ?? runStates[upstreamId])?.output ?? ''
    if (!output) continue
    const separator = text ? '\n\n' : ''
    text += (separator + output.slice(0, limit - text.length)).slice(0, limit - text.length)
  }
  return text
}


export function assembleEffectiveInput(node: FlowNode, nodeById: Map<string, FlowNode>, upstreamIdsByNode: Map<string, string[]>, runStates: Record<string, NodeRun>, limit = Infinity): string {
  return hasVideoInputOverride(node) ? node.videoInputOverride!.slice(0, limit) : assembleAutomaticInput(node, nodeById, upstreamIdsByNode, runStates, limit)
}

export interface NodeViewOptions {
  videoRuns?: ReadonlyMap<string, VideoRunView>
  videoSubmitting?: ReadonlySet<string>
  exclusiveRunStatus?: RunStatus
  videoActivityHint?: string
  referenceUploadingNodeId?: string
  nodes: FlowNode[]
  nodeById: Map<string, FlowNode>
  upstreamIdsByNode: Map<string, string[]>
  runStates: Record<string, NodeRun>
  runStatus: RunStatus
  runId?: string
  selected: string | null
  multiSelected: ReadonlySet<string>
  settingsOpen: boolean
  instrNodeId: string | null
  inputNodeId: string | null
  renamingNodeId: string | null
  modelNames: Map<string, string>
  videoModelNames: Map<string, string>
  imageSizes?: ReadonlyMap<string, Size>
  edges?: FlowEdge[]
}

// 纯函数，供显式 useMemo 缓存与大图回归测试共同使用。
export function buildNodeViews({ nodes, nodeById, upstreamIdsByNode, runStates, runStatus, runId = '', videoRuns, videoSubmitting, exclusiveRunStatus = runStatus, videoActivityHint, referenceUploadingNodeId, selected, multiSelected, settingsOpen, instrNodeId, inputNodeId, renamingNodeId, modelNames, videoModelNames, imageSizes, edges = [] }: NodeViewOptions): NodeView[] {
  const canResume = Object.keys(runStates).length > 0 && runStatus !== 'running'
  const connections = portConnections(nodeById, edges)
  const resultIndex = selectedResultIndex(nodes)
  return nodes.map((n) => {
    const owned = n.role === 'video' ? videoRuns?.get(n.id) : undefined
    const nodeRunStatus = (n.role === 'video' && videoRuns ? owned?.status ?? exclusiveRunStatus : runStatus) as RunStatus
    const nodeRunId = owned?.id ?? runId
    const live = runStates[n.id]
    const selectedResult = resultIndex.get(n.resultCurrentId ?? '')
    const rs = live?.status === 'running' || live?.status === 'queued' || (n.role === 'video' && live?.status === 'failed') ? live : selectedResult ?? live
    const mediaResult = n.role === 'video' ? videoPreviewState(n, live, selectedResult) : rs
    const videoProgress = n.role === 'video' && !n.mediaDisplayOnly ? videoGenerationProgress(live, nodeRunStatus) : undefined
    const videoPaused = n.role === 'video' && !n.mediaDisplayOnly && videoTaskPaused(live, nodeRunStatus)
    const runStopped = n.role !== 'image' && nodeRunStatus === 'stopped' && (live?.status === 'queued' || live?.status === 'running')
    const videoStopped = n.role === 'video' && runStopped
    const imageStatus = n.role === 'image' ? n.imageGeneration?.status : undefined
    const imagePaused = imageStatus === 'running' && n.imageGeneration?.paused === true
    const queue = n.role === 'image'
      ? imageStatus === 'running' && !imagePaused ? n.imageGeneration?.queue : undefined
      : !videoPaused && nodeRunStatus === 'running' && (live?.status === 'queued' || live?.status === 'running') ? live.queue : undefined
    const imageProgress = imageGenerationProgress(n, imageSizes)
    const status = runStopped ? 'idle' : imagePaused || videoPaused ? 'paused' : imageProgress ? 'running' : imageStatus === 'succeeded' ? 'done' : imageStatus === 'running' || imageStatus === 'failed' ? imageStatus : rs?.status ?? 'idle'
    const upstreamNodes = (upstreamIdsByNode.get(n.id) ?? [])
      .map((id) => nodeById.get(id))
      .filter((candidate): candidate is FlowNode => candidate !== undefined)
    const upstreamTextRefs = upstreamTextReferences(n, upstreamNodes, runStates)
    const hasUpstreamInput = upstreamTextRefs.length > 0
    const inputOverridden = hasVideoInputOverride(n)
    // 对文字任务来说，空的本地正文表示“没有额外补充”，仍跟随上游上下文。
    // 历史数据里的 inputMode=override 不能单独把空正文当成覆盖，否则画布会显示
    // 已经遮住上游的假象，而运行时实际仍会合并上游输出。
    const localInputOverridden = hasUpstreamInput && canEditConnectedText(n) && n.input !== ''
    // 普通/万能文字任务保留一段可编辑的本块正文；输入/输出和图片等直通节点
    // 仍然只读。视频虽有文字上游，但由视频编辑器处理本块覆盖，因此也保持可编辑。
    const inputReadOnly = hasUpstreamInput && n.role !== 'video' && !canEditConnectedText(n)
    const inputMode = hasUpstreamInput && !inputOverridden && !localInputOverridden ? 'auto' : 'override'
    // 文字任务的上游输出现在以顶部卡片展示，不应因为等待完整上游正文而锁住
    // 本块正文编辑器；只有直通/视频任务仍需要完整输入时才进入加载态。
    const resultEditor = !!n.autoOutputFor || inputReadOnly
    const inputLoading = resultEditor ? upstreamNodes.some(source => {
      if (source.role === 'image' || source.role === 'video' || source.mediaDisplayOnly) return false
      const result = currentTextResult(source, runStates[source.id])
      return result ? !!result.state.outputTruncated : runStates[source.id]?.status === 'done'
    }) : !inputOverridden && !localInputOverridden && !canEditConnectedText(n) && upstreamTextRefs.some((item) => item.truncated)
    const needsFullInput = (settingsOpen && selected === n.id) || instrNodeId === n.id || inputNodeId === n.id
    const automaticInput = assembleAutomaticInput(n, nodeById, upstreamIdsByNode, runStates, needsFullInput ? Infinity : 420, resultIndex)
    const connectedTextInput = localInputOverridden ? (n.input ?? '') : ''
    const actualInput = inputOverridden
      ? n.videoInputOverride!.slice(0, needsFullInput ? Infinity : 420)
      : localInputOverridden
        ? connectedTextInput.slice(0, needsFullInput ? Infinity : 420)
        : automaticInput
    const inputPreview = actualInput
      ? compactPreview(actualInput, 104)
      : ''
    // connected text 的上游正文只作为运行时上下文和顶部引用卡片，编辑器本身
    // 只承载当前节点保存的本地正文，避免把不可编辑的上游内容重复塞进输入框。
    const editorInput = hasUpstreamInput && canEditConnectedText(n) ? (n.input ?? '') : actualInput
    const selectedImage = n.role === 'image' ? currentImage(n) : undefined
    const imageThumbs =
      n.role === 'image'
        ? (selectedImage ? [selectedImage.attachment] : [])
            .filter((a) => a.kind === 'img')
            .map((a) => ({ assetId: a.assetId, name: a.name, thumb: assetPreviewUrl(a.assetId) }))
        : []
    const previewSource =
      n.role === 'image'
        ? imageThumbs.length > 0
          ? `${imageThumbs.length} 张图片,下游任务输入 @ 可引用`
          : '(空)打开任务编辑器,上传或从资产库选择图片…'
        : n.role === 'video'
          ? // 视频块:上方展示来自上游的提示词正文
            actualInput
          : actualInput
    const preview = compactPreview(previewSource, 104)
    const previewLabel =
      n.role === 'image'
        ? '图片'
        : n.role === 'video'
          ? '输入'
          : '输入'
    const stat1 = n.io ? (status === 'done' ? '直通' : '—') : fmtTokens(rs?.tokens ?? 0)
    const stat2 = fmtDuration(rs?.durationMs ?? 0)
    const mediaItems = nodeMediaItems(n, mediaResult)
    const naturalImage = n.role === 'image' ? imageSizes?.get(mediaItems[0]?.assetId ?? '') : undefined
    const size = n.role === 'image' ? imageNodeSize(naturalImage) : { width: 236, height: 236 * 9 / 16 }
    const reportedUsage = n.role === 'image' ? n.imageGeneration?.usage : rs?.usage
    const isTextTask = n.role == null || n.role === 'work' || n.role === 'universal'
    const fallbackTokens = isTextTask && rs && rs.tokens > 0 ? rs.tokens : undefined
    const usage = reportedUsage
      ? reportedUsage.tokens != null || fallbackTokens == null
        ? reportedUsage
        : { ...reportedUsage, tokens: fallbackTokens }
      : fallbackTokens != null
        ? { tokens: fallbackTokens, settled: false }
        : undefined
    return {
      queuePosition: queue?.position,
      queueTotal: queue?.total,
      autoOutputFor: n.autoOutputFor,
      videoProgress: videoProgress?.value,
      videoPaused,
      videoReviewRejected: n.role === 'video' && !n.mediaDisplayOnly && rs?.status === 'failed' && (rs.videoFailureCode === 'content_review' || isCanvasVideoRun(nodeRunId) && isCanvasReviewFailure(rs)),
      videoRetryRunId: n.role === 'video' && !n.mediaDisplayOnly && rs?.status === 'failed' ? isCanvasVideoRun(nodeRunId) && isCanvasReviewFailure(rs) ? nodeRunId : rs.videoFailureCode === 'content_review' ? rs.videoRetryRunId : undefined : undefined,
      videoProgressLabel: videoProgress?.label,
      videoProgressKind: videoProgress?.kind,
      videoProgressCompact: videoProgress?.compact,
      generationEstimate: videoProgress?.generationEstimate,
      usage,
      imageError: n.role === 'image' && n.imageGeneration?.status === 'failed' ? generationError(n.imageGeneration.error || '图片生成失败') : undefined,
      imageFeedback: n.role === 'image' ? imageNodeFeedback(n, rs) : undefined,
      imageProgress: imageProgress?.value,
      imageProgressAssetId: imageProgress?.assetId,
      imagePaused,
      // Regeneration owns its status, while the selected saved image remains
      // usable. Keep its progress separate from the full first-result overlay.
      imageProgressCompact: imageStatus === 'running' && !imagePaused && !!selectedImage?.attachment.assetId
        && selectedImage.id !== n.imageGeneration?.id && mediaItems[0]?.kind === 'image'
        && mediaItems[0].assetId !== n.imageGeneration?.resultAssetId,
      imageHistoryCount: n.role === 'image' ? n.imageHistory?.length ?? (n.attachments?.length ?? 0) : 0,
      videoPreferred: n.videoPreferred,
      subjectBadge: imageSubjectBadge(n),
      ...size,
      ...nodePortViews(n, size, connections.inputs.get(n.id), connections.outputs.get(n.id)),
      inputLoading,
      id: n.id,
      x: n.x,
      y: n.y,
      title: n.title,
      icon: n.icon,
      io: n.io,
      model: n.model
        ? ((n.role === 'video' ? videoModelNames : modelNames).get(n.model) ?? n.model)
        : '',
      modelRef: n.model,
      video: n.video ?? {},
      extraPromptPreview: '',
      instr: n.instr,
      preview,
      previewLabel,
      instructionPreview: '',
      inputReadOnly,
      hasUpstreamInput,
      inputOverridden: inputOverridden || localInputOverridden,
      inputPreview,
      // 画布卡片只保留短摘要，打开编辑器时才展示完整正文。
      inputContent:
        needsFullInput
          ? inputLoading ? '' : editorInput
          : compactPreview(editorInput, 104),
      automaticInputContent: settingsOpen && selected === n.id ? automaticInput : compactPreview(automaticInput, 104),
      upstreamTextReferences: upstreamTextRefs,
      inputMode,
      statusCls: statusClsOf(status),
      statusText: runStopped ? '已停止等待' : imagePaused || videoPaused ? '已暂停' : STATE_TEXT[status] ?? status,
      selected: selected === n.id || multiSelected.has(n.id),
      multiSelected: multiSelected.size > 1 && multiSelected.has(n.id),
      statText: stat1 === '—' && stat2 === '—' ? '—' : `${stat1} · ${stat2}`,
      output: rs?.output ?? '',
      outputUrl: mediaResult?.outputAssetId ? assetRawUrl(mediaResult.outputAssetId) : '',
      outputMime: mediaResult?.outputMime ?? '',
      error: videoPaused ? videoPauseReason(live?.videoProgress?.phase, live?.videoProgress?.label) : canvasFailureMessage(rs) ?? generationError(rs?.error),
      role: n.role,
      imageDisplayOnly: n.imageDisplayOnly,
      mediaDisplayOnly: n.mediaDisplayOnly,
      imageThumbs,
      mediaItems,
      mediaEmptyText: mediaEmptyText(n.role, status),
      mediaNotice: videoStopped ? '已停止本地等待' : videoPaused ? '已暂停' : videoProgress ? videoProgress.label : n.role === 'image' ? imagePaused ? '已暂停' : imageProgress?.label ?? '' : mediaNotice(n, rs) + (n.role === 'video' && mediaResult && mediaResult !== rs && (status === 'failed' || status === 'queued' || status === 'running') ? ' · 预览历史结果' : ''),
      videoRunId: owned?.id,
      videoSubmitting: videoSubmitting?.has(n.id),
      videoActivityHint: n.role === 'video' ? videoActivityHint : undefined,
      referenceUploading: referenceUploadingNodeId === n.id,
      videoResumeRunId: videoPaused && canvasVideoPaused(live?.videoProgress?.phase) && isCanvasVideoRun(nodeRunId) ? nodeRunId : undefined,
      videoStopLabel: n.role === 'video' && (owned || isCanvasVideoRun(nodeRunId)) && nodeRunStatus === 'running' && (live?.status === 'running' || live?.status === 'queued') ? live.status === 'queued' || ['canvas_queued', 'canvas_preparing'].includes(live.videoProgress?.phase ?? '') ? '取消本次任务' : '结束本站等待' : undefined,
      settingsOpen: selected === n.id && settingsOpen,
      renaming: renamingNodeId === n.id,
      hasInstr: false,
      attachCount: n.attachments?.length ?? 0,
      attachments: n.attachments ?? [],
      roleText:
        n.role === 'input'
          ? '输入'
          : n.role === 'output'
            ? '输出'
            : n.role === 'universal'
              ? '万能'
              : n.role === 'image'
                ? '图片'
                : n.role === 'video'
                  ? '视频'
                  : '',
      canResume,
      runDisabled: n.role === 'video' && videoRuns ? exclusiveRunStatus === 'running' || owned?.status === 'running' || videoSubmitting?.has(n.id) === true : runStatus === 'running',
    }
  })

}
