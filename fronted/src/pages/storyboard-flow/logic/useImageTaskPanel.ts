import { imageModelOptions } from './imageModelOptions'
import { collectImageReferences, imageReferencePrompt } from './imageReferences'
import { useVideoComposer } from './useVideoComposer'
import { composerReferenceSources } from './composerReferenceSources'
import { useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type DragEvent, type KeyboardEvent } from 'react'
import { assetPreviewUrl } from '../../../api/asset'
import { listImageModels, type ApiImageModel, type ApiImageQuality } from '../../../api/workflow'
import { VideoSubmissionPendingError } from './videoSubmissionJournal'
import type { FlowController } from './useStoryboardFlow'
import type { FlowNode, NodeAttachment } from './types'
import { currentImage, imageVersions, imageReferenceError } from './imageTask'
import { imageReferenceLimits } from './imageReferenceLimits'
import { imageParameterView, imageQualityPatch } from './imageParameters'
import { imageProgressLabel } from './imageGenerationProgress'
import { imageGenerationControl } from './imageGenerationControl'
import { referenceDisplayItem } from './referenceDisplay'
import type { TaskCardMessage } from './taskCardFeedback'
import { imageErrorCode, imageErrorFromCause, imagePublicMessage } from '../../../utils/imageErrors'
import { imageMessageFeedback } from './imageTaskFeedback'
import { ApiError } from '../../../api/http'

// 编辑器会按节点挂载和卸载；保留已读取的管理分组目录，避免每次打开都先显示加载态。
const cachedImageModels = new Map<number, ApiImageModel[]>()

export function useImageTaskPanel(flow: FlowController, node: FlowNode) {
  const uploadInput = useRef<HTMLInputElement | null>(null)
  function setUploadEl(el: HTMLInputElement | null) { uploadInput.current = el }
  function pickUpload() { uploadInput.current?.click() }
  const historyOpen = flow.imageHistoryOpen
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [modelStatus, setModelStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [models, setModels] = useState<ApiImageModel[]>(() => flow.userId ? cachedImageModels.get(flow.userId) ?? [] : [])
  const [requestPending, setGenerating] = useState(false)
  const [controlBusy, setControlBusy] = useState<'pause' | 'resume' | null>(null)
  const [pendingNotice, setPendingNotice] = useState('')
  const changingGeneration = useRef(false)
  const generationPending = useRef(false)
  const pollingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const applied = useRef('')
  const pollVersion = useRef(0)
  const [modelNotice, setModelNotice] = useState('正在读取生图模型…')
  const alive = useRef(true), uploading = useRef(false)
  useEffect(() => {
    alive.current = true
    let active = true
    listImageModels().then(result => { if (flow.userId) cachedImageModels.set(flow.userId, result.list); if (active) { flow.cacheImageModelCatalog(result.list); setModels(result.list); setModelStatus('ready'); setModelNotice(result.message || (result.list.length ? '请选择生图模型' : '尚未配置生图模型')) } }).catch(() => { if (active) { const cached = flow.userId ? cachedImageModels.get(flow.userId) ?? [] : []; flow.cacheImageModelCatalog(cached); setModels(cached); setModelStatus(cached.length ? 'ready' : 'error'); setModelNotice(cached.length ? '' : '生图模型读取失败，暂不可生成') } })
    const version = ++pollVersion.current
    void pollGeneration(version)
    return () => { active = false; alive.current = false; clearTimeout(pollingTimer.current) }
    // This editor is keyed by workflow and node; polling must keep that identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const current = currentImage(node)
  const view = flow.nodeViews.find(item => item.id === node.id)
  const control = imageGenerationControl(node.imageGeneration)
  const generating = requestPending || node.imageGeneration?.status === 'running' || view?.imageProgress != null
  const generationLabel = control.paused ? control.pausedLabel : view?.imageProgress != null ? view.mediaNotice : imageProgressLabel(0)
  const prompt = node.image?.prompt ?? view?.automaticInputContent ?? ''
  const disabled = busy || generating || controlBusy != null || flow.imageTaskLocked(node.id)
  const references = (node.image?.references ?? []).map(item => ({ ...item, url: assetPreviewUrl(item.assetId) }))
  const inputReferences = collectImageReferences(node, flow.nodes, flow.imageEdges)
  const candidates = inputReferences.filter(item => !item.own).map(item => ({ ...item, sourceTitle: item.source, url: item.thumb }))
  const selectedModel = models.find(item => item.ref === node.model)
  const referenceLimits = imageReferenceLimits(selectedModel?.capabilities)
  // 已受理（包括暂停核对）的任务继续原请求；新设置只校验可编辑的新任务草稿。
  const referenceSizeError = generating ? '' : imageReferenceError(inputReferences, referenceLimits)
  const parameters = imageParameterView(selectedModel, node.image, generating ? 0 : inputReferences.length, disabled)
  const referenceLimitNote = selectedModel && !generating ? `参考图最多 ${referenceLimits.maxReferences} 张，单张小于 ${referenceLimits.maxImageBytes / 1024 / 1024}MB，合计小于 ${referenceLimits.maxTotalBytes / 1024 / 1024}MB（含连线图片）。` : ''
  const composer = useVideoComposer({ id: node.id, role: 'image', attachments: [], inputContent: imageReferencePrompt(prompt, inputReferences), inputReadOnly: disabled, inputLoading: false }, inputReferences,
    (_id, value) => setPrompt(value), (id, files) => flow.uploadImageFiles(id, files, true), async () => false, [], composerReferenceSources(flow, node.id))
  const versions = imageVersions(node).toReversed().map(version => ({ ...version, url: assetPreviewUrl(version.attachment.assetId), selected: version.id === current?.id, time: version.createdAt ? new Date(version.createdAt).toLocaleString() : '历史上传', label: version.source === 'generated' ? '生成' : version.source === 'asset' ? '资产库' : '上传' }))
  async function pollGeneration(version = pollVersion.current) {
    try {
      const result = await flow.readImageGeneration(flow.wfId, node.id)
      if (!alive.current || version !== pollVersion.current) return
      if (!result) { if (!changingGeneration.current) pollingTimer.current = setTimeout(() => void pollGeneration(version), 4000); return }
      const state = result.imageGeneration
      setError(previous => ['offline', 'session', 'progress_unavailable', 'result_unknown', 'submission_unknown', 'duplicate'].includes(imageErrorCode(previous) ?? '') ? '' : previous)
      flow.setImageGenerationState(flow.wfId, node.id, state)
      const running = state?.status === 'running'
      generationPending.current = running
      setGenerating(running)
      if (running && !state.paused) pollingTimer.current = setTimeout(() => void pollGeneration(version), 4000)
      else if (!running && state && applied.current !== state.id) {
        applied.current = state.id
        if (state.status === 'succeeded') flow.applyGeneratedImage(flow.wfId, result)
      }
    } catch (cause) { if (alive.current && version === pollVersion.current) { setError(cause instanceof Error ? cause.message : '读取生图进度失败'); if (generationPending.current && !changingGeneration.current) pollingTimer.current = setTimeout(() => void pollGeneration(version), 4000) } }
  }
  async function changeGeneration() {
    const state = node.imageGeneration
    if (changingGeneration.current || !state || (!control.canPause && !control.canResume)) return
    const action = control.paused ? 'resume' : 'pause'
    changingGeneration.current = true
    const version = ++pollVersion.current
    clearTimeout(pollingTimer.current)
    setControlBusy(action); setError('')
    try {
      const result = await flow.controlImageGeneration(node.id, state.id, action)
      if (!alive.current || version !== pollVersion.current) return
      generationPending.current = result.imageGeneration?.status === 'running'
      setGenerating(generationPending.current)
    } catch (cause) {
      if (alive.current && version === pollVersion.current) setError(cause instanceof Error ? cause.message : '任务操作未确认，正在重新核对状态')
    } finally {
      changingGeneration.current = false
      if (alive.current && version === pollVersion.current) { setControlBusy(null); void pollGeneration(version) }
    }
  }
  // 独立提交只保存当前图片块与直接参考来源，不先整图保存；丢失回执只按原编号核对。
  async function generate() {
    if (parameters.parameterError || referenceSizeError || disabled || generationPending.current || !composer.value.trim() || composer.pastingImages || !selectedModel?.ready) return
    pollVersion.current++; generationPending.current = true; setGenerating(true); setError(''); setPendingNotice(''); clearTimeout(pollingTimer.current)
    const workflowId = flow.wfId
    try {
      flow.updateImageConfig(node.id, { ...imageQualityPatch(selectedModel, node.image), prompt: composer.value }, selectedModel)
      flow.prepareImageGeneration(node.id, composer.value)
      const generationId = await flow.submitImage(node.id)
      if (!alive.current) return
      // 受理后立即显示原任务排队状态；后续进度只来自服务端只读投影。
      if (node.imageGeneration?.id !== generationId) flow.setImageGenerationState(workflowId, node.id, { id: generationId, model: node.model, status: 'running', phase: 'queued', progress: 0, progressKind: 'stage' })
      flow.watchGeneratedImage(node.id)
      await pollGeneration()
    } catch (cause) {
      if (!alive.current) return
      if (cause instanceof VideoSubmissionPendingError) {
        // 未知结果不是失败：保留原编号，再次点击发送只核对原提交，不会重复生成。
        setGenerating(false); generationPending.current = false
        setPendingNotice(cause.message)
        flow.watchGeneratedImage(node.id)
        return
      }
      const code = imageErrorFromCause(cause)
      const message = imagePublicMessage(cause instanceof Error ? cause.message : undefined, code)
      setError(message)
      const duplicate = cause instanceof ApiError && code === 'duplicate'
      setGenerating(false); generationPending.current = false
      if (duplicate) { flow.watchGeneratedImage(node.id); void pollGeneration(); return }
      flow.setImageGenerationState(workflowId, node.id, { id: `request-${Date.now()}`, model: node.model, status: 'failed', error: message, errorCode: code })
    }
  }
  const modelOptions = imageModelOptions(models, node.model, modelStatus, modelNotice, disabled)
  function setModel(value: string) {
    if (disabled) return
    const nextModel = models.find(item => item.ref === value)
    flow.updateImageModel(node.id, value, nextModel)
    flow.updateImageConfig(node.id, imageQualityPatch(nextModel, node.image), nextModel)
  }
  function setRatio(value: string) { if (disabled) return; flow.updateImageConfig(node.id, { aspectRatio: value }, selectedModel) }
  function setResolution(value: string) { if (disabled) return; flow.updateImageConfig(node.id, { resolution: value }, selectedModel) }
  function setQuality(value: string) { if (disabled || !parameters.qualities.some(option => option.value === value && !option.disabled)) return; flow.updateImageConfig(node.id, { quality: value as ApiImageQuality }, selectedModel) }
  const canGenerate = !parameters.parameterError && !referenceSizeError && !disabled && !composer.pastingImages && !!composer.value.trim() && !!selectedModel?.ready
  async function upload(files: File[]) {
    if (uploading.current || disabled) return
    uploading.current = true
    setBusy(true); setError('')
    try { await flow.uploadImageFiles(node.id, files, true) }
    catch (cause) { if (alive.current) setError(cause instanceof Error ? cause.message : '上传失败，请重试') }
    finally { uploading.current = false; if (alive.current) setBusy(false) }
  }
  function onFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []); event.target.value = ''
    if (files.length) void upload(files)
  }
  function onPaste(event: ClipboardEvent) {
    const files = Array.from(event.clipboardData.files).filter(file => file.type.startsWith('image/'))
    if (!files.length) return
    event.preventDefault(); event.stopPropagation(); void upload(files)
  }
  function onDragOver(event: DragEvent) { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = disabled ? 'none' : 'copy' } }
  function onDrop(event: DragEvent) { event.preventDefault(); event.stopPropagation(); void upload(Array.from(event.dataTransfer.files)) }
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation()
      if (historyOpen) flow.closeImageHistory()
      else flow.closeNodeSettings()
    }
    if (event.key === 'Delete' || event.key === 'Backspace') event.stopPropagation()
  }
  function toggleHistory() { flow.toggleImageHistory() }
  function choose(id: string) { if (!disabled) flow.selectImageVersion(node.id, id) }
  function setName(value: string) { flow.updateTitle(node.id, value) }
  function setPrompt(value: string) { flow.updateImageConfig(node.id, { prompt: value }) }
  function restorePrompt() { flow.updateImageConfig(node.id, { prompt: null }) }
  function removeReference(id: string) { flow.updateImageConfig(node.id, { references: (node.image?.references ?? []).filter(item => item.assetId !== id) }) }
  function addReference(item: NodeAttachment) { flow.addImageReferences(node.id, [item]) }
  function referenceCurrent() { if (current) addReference(current.attachment) }
  function pickAsset() { flow.openAssetPickerFor(node.id, 'img', undefined, true) }
  const feedbackError = parameters.parameterError || referenceSizeError || error || composer.error
  const feedback: TaskCardMessage | undefined = controlBusy ? { label: controlBusy === 'pause' ? '正在暂停任务' : '正在继续任务' }
    : pendingNotice && !requestPending && node.imageGeneration?.status !== 'running' ? { label: '提交待核对', message: pendingNotice, tone: 'paused' }
    : busy || composer.pastingImages ? { label: '正在上传素材' }
    : parameters.parameterError || referenceSizeError ? { label: '请调整图片参考或参数', message: parameters.parameterError || referenceSizeError, tone: 'error' }
    : feedbackError ? imageMessageFeedback(feedbackError, node.model)
    : node.imageGeneration?.status === 'running' || node.imageGeneration?.status === 'failed' || view?.imageProgress != null ? undefined
    : requestPending ? { label: '正在提交图片任务' } : undefined
  return { ...parameters, capabilityNote: [parameters.capabilityNote, referenceLimitNote].filter(Boolean).join(' '), feedback, composer, inputReferences: inputReferences.map(referenceDisplayItem), generating, generationLabel, paused: control.paused, showGenerationControl: controlBusy != null || control.canPause || control.canResume, controlBusy, changeGeneration: () => void changeGeneration(), generate: () => void generate(), canGenerate, modelOptions, setModel, setRatio, setResolution, setQuality, setUploadEl, pickUpload, current, prompt, disabled, busy, error: referenceSizeError || error || composer.error, modelNotice, references, candidates, versions, historyOpen, toggleHistory, choose, setName, setPrompt, restorePrompt, removeReference, addReference, referenceCurrent, pickAsset, onFiles, onPaste, onDragOver, onDrop, onKeyDown }
}
