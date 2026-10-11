import { imageModelOptions } from './imageModelOptions'
import { collectImageReferences, imageReferencePrompt } from './imageReferences'
import { useVideoComposer } from './useVideoComposer'
import { useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type DragEvent, type KeyboardEvent } from 'react'
import { assetRawUrl } from '../../../api/asset'
import { listImageModels, generateNodeImage, getImageGeneration, type ApiImageModel } from '../../../api/workflow'
import type { FlowController } from './useStoryboardFlow'
import type { FlowNode, NodeAttachment } from './types'
import { currentImage, imageVersions, imageReferenceSizeError } from './imageTask'

// 编辑器会按节点挂载和卸载；保留已读取的管理分组目录，避免每次打开都先显示加载态。
let cachedImageModels: ApiImageModel[] = []

export function useImageTaskPanel(flow: FlowController, node: FlowNode) {
  const uploadInput = useRef<HTMLInputElement | null>(null)
  function setUploadEl(el: HTMLInputElement | null) { uploadInput.current = el }
  function pickUpload() { uploadInput.current?.click() }
  const historyOpen = flow.imageHistoryOpen
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [modelStatus, setModelStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [models, setModels] = useState<ApiImageModel[]>(() => cachedImageModels)
  const [generating, setGenerating] = useState(false)
  const generationPending = useRef(false)
  const pollingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const applied = useRef('')
  const pollVersion = useRef(0)
  const [modelNotice, setModelNotice] = useState('正在读取生图模型…')
  const alive = useRef(true), uploading = useRef(false)
  useEffect(() => {
    alive.current = true
    let active = true
    listImageModels().then(result => { cachedImageModels = result.list; if (active) { setModels(result.list); setModelStatus('ready'); setModelNotice(result.message || (result.list.length ? '请选择生图模型' : '尚未配置生图模型')) } }).catch(() => { if (active) { setModels(cachedImageModels); setModelStatus(cachedImageModels.length ? 'ready' : 'error'); setModelNotice(cachedImageModels.length ? '' : '生图模型读取失败，暂不可生成') } })
    const version = ++pollVersion.current
    void pollGeneration(version)
    return () => { active = false; alive.current = false; clearTimeout(pollingTimer.current) }
    // This editor is keyed by workflow and node; polling must keep that identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const current = currentImage(node)
  const view = flow.nodeViews.find(item => item.id === node.id)
  const prompt = node.image?.prompt ?? view?.automaticInputContent ?? ''
  const disabled = busy || generating || flow.runStatus === 'running'
  const references = (node.image?.references ?? []).map(item => ({ ...item, url: assetRawUrl(item.assetId) }))
  const upstream = new Set(flow.imageEdges.filter(edge => edge.to === node.id && edge.kind !== 'version').map(edge => edge.from))
  const candidates = flow.nodes.filter(item => upstream.has(item.id)).flatMap(item => (item.attachments ?? []).filter(a => a.kind === 'img').map(attachment => ({ ...attachment, sourceTitle: item.title, url: assetRawUrl(attachment.assetId) })))
  const inputReferences = collectImageReferences(node, flow.nodes, flow.imageEdges)
  const referenceSizeError = imageReferenceSizeError(inputReferences)
  const composer = useVideoComposer({ id: node.id, role: 'image', attachments: [], inputContent: imageReferencePrompt(prompt, inputReferences), inputReadOnly: disabled, inputLoading: false }, inputReferences,
    (_id, value) => setPrompt(value), (id, files) => flow.uploadImageFiles(id, files, true), async () => false, [])
  const versions = imageVersions(node).toReversed().map(version => ({ ...version, url: assetRawUrl(version.attachment.assetId), selected: version.id === current?.id, time: version.createdAt ? new Date(version.createdAt).toLocaleString() : '历史上传', label: version.source === 'generated' ? '生成' : version.source === 'asset' ? '资产库' : '上传' }))
  async function pollGeneration(version = pollVersion.current) {
    try {
      const result = await getImageGeneration(flow.wfId, node.id)
      if (!alive.current || version !== pollVersion.current) return
      const state = result.imageGeneration
      flow.setImageGenerationState(flow.wfId, node.id, state)
      const running = state?.status === 'running'
      generationPending.current = running
      setGenerating(running)
      if (running) pollingTimer.current = setTimeout(() => void pollGeneration(version), 4000)
      else if (state && applied.current !== state.id) {
        applied.current = state.id
        if (state.status === 'succeeded') flow.applyGeneratedImage(flow.wfId, result)
        else if (state.error) setError(state.error)
      }
    } catch (cause) { if (alive.current) { setError(cause instanceof Error ? cause.message : '读取生图进度失败'); if (generationPending.current) pollingTimer.current = setTimeout(() => void pollGeneration(version), 4000) } }
  }
  async function generate() {
    if (referenceSizeError || disabled || generationPending.current || !composer.value.trim() || composer.pastingImages || !models.some(item => item.ref === node.model && item.ready)) return
    pollVersion.current++; generationPending.current = true; setGenerating(true); setError(''); clearTimeout(pollingTimer.current)
    try {
      flow.updateImageConfig(node.id, { prompt: composer.value })
      if (!await flow.saveImageDraft()) throw new Error('保存失败，未提交生成')
      await generateNodeImage(flow.wfId, node.id)
      flow.watchGeneratedImage(node.id)
      if (alive.current) await pollGeneration()
    } catch (cause) { if (alive.current) { setError(cause instanceof Error ? cause.message : '提交失败，请核对任务记录后再重试'); setGenerating(false); generationPending.current = false; flow.setImageGenerationState(flow.wfId, node.id, { id: `request-${Date.now()}`, status: 'failed', error: cause instanceof Error ? cause.message : '提交失败，请核对任务记录后再重试' }) } }
  }
  const modelOptions = imageModelOptions(models, node.model, modelStatus, modelNotice, disabled)
  function setModel(value: string) { if (disabled) return; flow.updateImageModel(node.id, value) }
  function setRatio(value: string) { if (disabled) return; flow.updateImageConfig(node.id, { aspectRatio: value }) }
  function setResolution(value: string) { if (disabled) return; flow.updateImageConfig(node.id, { resolution: value }) }
  function setQuality(value: string) { if (disabled) return; flow.updateImageConfig(node.id, { quality: value as 'standard' | 'hd' }) }
  const ratios = ['1:1', '16:9', '9:16', '3:2', '2:3', '4:3', '3:4'].map(value => ({ value, label: value, disabled }))
  const resolutions = ['1K', '2K', '4K'].map(value => ({ value, label: value, disabled }))
  const qualities = [{ value: 'standard', label: '标准', disabled }, { value: 'hd', label: '高清', disabled }]
  const canGenerate = !referenceSizeError && !disabled && !composer.pastingImages && !!composer.value.trim() && models.some(item => item.ref === node.model && item.ready)
  async function upload(files: File[], asReference = false) {
    if (uploading.current || disabled) return
    uploading.current = true
    setBusy(true); setError('')
    try { await flow.uploadImageFiles(node.id, files, asReference) }
    catch (cause) { if (alive.current) setError(cause instanceof Error ? cause.message : '上传失败，请重试') }
    finally { uploading.current = false; if (alive.current) setBusy(false) }
  }
  function onFiles(event: ChangeEvent<HTMLInputElement>, asReference = false) {
    const files = Array.from(event.target.files ?? []); event.target.value = ''
    if (files.length) void upload(files, asReference)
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
  function pickAsset() { flow.openAssetPickerFor(node.id, 'img') }
  return { composer, inputReferences, generating, generate: () => void generate(), canGenerate, modelOptions, setModel, setRatio, setResolution, setQuality, ratios, resolutions, qualities, setUploadEl, pickUpload, current, prompt, disabled, busy, error: referenceSizeError || error || composer.error, modelNotice, references, candidates, versions, historyOpen, toggleHistory, choose, setName, setPrompt, restorePrompt, removeReference, addReference, referenceCurrent, pickAsset, onFiles, onPaste, onDragOver, onDrop, onKeyDown }
}
