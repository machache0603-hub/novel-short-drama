import { useCallback, useEffect, useRef, useState } from 'react'
import { uploadAssets, type ApiAsset } from '../../../api/asset'
import { canvasMediaError } from './canvasImages'
import { useStableEvent } from './useStableEvent'

export interface CanvasUploadTarget { workflowId: string; sequence: number; worldX: number; worldY: number }
export interface CanvasUploadPreview {
  id: string
  batchId: string
  name: string
  url: string
  kind: 'image' | 'video' | 'audio'
  x: number
  y: number
  status: 'uploading' | 'failed'
  error: string
  batchSize: number
}
interface UploadBatch {
  id: string
  files: File[]
  target: CanvasUploadTarget
  previews: CanvasUploadPreview[]
  controller?: AbortController
}
interface Options {
  dir: string
  canUpload: () => boolean
  isCurrent: (target: CanvasUploadTarget) => boolean
  onUploaded: (assets: ApiAsset[], target: CanvasUploadTarget) => void
  onUploading: (delta: number) => void
  onNotice: (message: string) => void
}

function releaseBatch(batch: UploadBatch) {
  batch.controller?.abort()
  batch.previews.forEach(preview => { if (preview.url) URL.revokeObjectURL(preview.url) })
}

// 本地预览不进入工作流定义、自动保存或撤销历史；只有上传成功的服务器资产才创建正式节点。
export function useCanvasUploads(options: Options) {
  const [previews, setPreviews] = useState<CanvasUploadPreview[]>([])
  const batches = useRef(new Map<string, UploadBatch>())
  const active = useRef<UploadBatch | null>(null)
  const sequence = useRef(0)
  const mounted = useRef(true)
  const canUpload = useStableEvent(options.canUpload)
  const isCurrent = useStableEvent(options.isCurrent)
  const onUploaded = useStableEvent(options.onUploaded)
  const onUploading = useStableEvent(options.onUploading)
  const onNotice = useStableEvent(options.onNotice)

  useEffect(() => {
    mounted.current = true
    const pending = batches.current
    return () => {
      mounted.current = false
      pending.forEach(releaseBatch)
      pending.clear()
      active.current = null
    }
  }, [])

  function publish() {
    if (mounted.current) setPreviews(Array.from(batches.current.values()).flatMap(batch => batch.previews))
  }

  function allowed(target: CanvasUploadTarget) {
    if (!mounted.current || !isCurrent(target)) return false
    if (active.current || !canUpload()) {
      onNotice('请等待画布载入、运行或上传完成')
      return false
    }
    return true
  }

  async function send(batch: UploadBatch) {
    const controller = new AbortController()
    batch.controller = controller
    batch.previews = batch.previews.map(preview => ({ ...preview, status: 'uploading', error: '' }))
    active.current = batch
    onUploading(1)
    publish()
    try {
      const assets = await uploadAssets(options.dir, batch.files, batch.files.map(file => file.name), 'rename', controller.signal)
      if (controller.signal.aborted || !mounted.current || batches.current.get(batch.id) !== batch || !isCurrent(batch.target)) return
      if (!assets.length) throw new Error('服务器未返回上传的素材，请重试')
      onUploaded(assets, batch.target)
      batches.current.delete(batch.id)
      releaseBatch(batch)
    } catch (error) {
      if (controller.signal.aborted || !mounted.current || batches.current.get(batch.id) !== batch || !isCurrent(batch.target)) return
      const message = error instanceof Error ? error.message : '上传素材失败'
      batch.previews = batch.previews.map(preview => ({ ...preview, status: 'failed', error: message }))
      onNotice(`上传素材失败：${message}`)
    } finally {
      if (active.current === batch) active.current = null
      onUploading(-1)
      publish()
    }
  }

  function start(files: File[], target: CanvasUploadTarget) {
    if (!allowed(target)) return
    const error = canvasMediaError(files)
    if (error) { onNotice(error); return }
    const id = `canvas-upload-${++sequence.current}`
    const batch: UploadBatch = { id, files, target, previews: [] }
    try {
      files.forEach((file, index) => {
        const kind = /\.(png|jpe?g|webp|gif)$/i.test(file.name) ? 'image' : /\.(mp4|webm|mov)$/i.test(file.name) ? 'video' : 'audio'
        const preview: CanvasUploadPreview = {
          id: `${id}-${index}`, batchId: id, name: file.name, kind,
          url: kind === 'image' ? URL.createObjectURL(file) : '',
          x: target.worldX + (index % 3) * 320, y: target.worldY + Math.floor(index / 3) * 260,
          status: 'uploading', error: '', batchSize: files.length,
        }
        batch.previews.push(preview)
      })
    } catch {
      releaseBatch(batch)
      onNotice('无法读取本地预览，请重新选择素材')
      return
    }
    batches.current.set(id, batch)
    void send(batch)
  }

  function retry(id: string) {
    const batch = batches.current.get(id)
    if (batch && allowed(batch.target)) void send(batch)
  }

  function dismiss(id: string) {
    const batch = batches.current.get(id)
    if (!batch || batch === active.current) return
    batches.current.delete(id)
    releaseBatch(batch)
    publish()
  }

  const reset = useCallback(() => {
    batches.current.forEach(releaseBatch)
    batches.current.clear()
    active.current = null
    setPreviews([])
  }, [])

  function isBusy() { return active.current !== null }
  return { previews, uploading: previews.some(preview => preview.status === 'uploading'), start, retry, dismiss, reset, isBusy }
}
