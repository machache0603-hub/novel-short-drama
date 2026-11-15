import type { ApiAsset } from '../../../api/asset'
import { canvasMediaError } from './canvasImages'

export interface CanvasUploadPosition { x: number; y: number }
export interface CanvasUploadTarget { workflowId: string; sequence: number; worldX: number; worldY: number }
export interface CanvasUploadPreview extends CanvasUploadPosition {
  id: string
  batchId: string
  name: string
  url: string
  kind: 'image' | 'video' | 'audio'
  status: 'uploading' | 'failed' | 'cancelled' | 'ready'
  error: string
  batchSize: number
}
export interface CanvasUploadDrag {
  begin: (id: string) => CanvasUploadPosition | undefined
  move: (id: string, position: CanvasUploadPosition) => void
  end: (id: string) => void
  point: (clientX: number, clientY: number) => CanvasUploadPosition
}
interface UploadAttempt { controller: AbortController; timer: ReturnType<typeof setTimeout>; released: boolean }
interface UploadBatch {
  id: string
  files: File[]
  target: CanvasUploadTarget
  previews: CanvasUploadPreview[]
  dragging: Set<string>
  attempt?: UploadAttempt
  assets?: ApiAsset[]
}
export interface CanvasUploadOptions {
  dir: string
  canUpload: () => boolean
  isCurrent: (target: CanvasUploadTarget) => boolean
  onUploaded: (assets: ApiAsset[], target: CanvasUploadTarget, positions: ReadonlyMap<string, CanvasUploadPosition>) => void
  onUploading: (delta: number) => void
  onNotice: (message: string) => void
}
interface ControllerOptions extends CanvasUploadOptions {
  upload: (dir: string, files: File[], paths: string[], conflict: 'rename', signal: AbortSignal) => Promise<ApiAsset[]>
  onChange: (previews: CanvasUploadPreview[]) => void
}

// Bound the entire request, including its response body. Retry is always manual.
export const CANVAS_UPLOAD_TIMEOUT_MS = 10 * 60_000
const timeoutMessage = '上传等待超时，请检查网络。原请求可能已被服务器接收，请先查看资产库，再选择重新上传。'
const cancelledMessage = '已取消本次上传，可重新上传或移除。原请求可能已被服务器接收，可先查看资产库。'

// Local previews never enter a saved workflow. Each attempt owns its counter,
// timeout and result; resetting or retrying cannot release a newer attempt.
export function createCanvasUploads(options: ControllerOptions) {
  const batches = new Map<string, UploadBatch>()
  let active: UploadAttempt | undefined, sequence = 0, alive = false
  const publish = () => { if (alive) options.onChange([...batches.values()].flatMap(batch => batch.previews)) }
  function releaseAttempt(batch: UploadBatch, attempt: UploadAttempt) {
    clearTimeout(attempt.timer)
    if (attempt.released) return
    attempt.released = true
    if (active === attempt) active = undefined
    if (batch.attempt === attempt) batch.attempt = undefined
    options.onUploading(-1)
  }
  function remove(batch: UploadBatch) {
    if (batches.get(batch.id) !== batch) return
    batches.delete(batch.id)
    if (batch.attempt) {
      const attempt = batch.attempt
      releaseAttempt(batch, attempt)
      attempt.controller.abort()
    }
    batch.previews.forEach(preview => { if (preview.url) URL.revokeObjectURL(preview.url) })
  }
  function current(batch: UploadBatch) {
    if (!alive || batches.get(batch.id) !== batch) return false
    if (options.isCurrent(batch.target)) return true
    remove(batch)
    publish()
    return false
  }
  function allowed(target: CanvasUploadTarget) {
    if (!alive || !options.isCurrent(target)) return false
    if (active || !options.canUpload()) { options.onNotice('请等待画布载入、运行或上传完成'); return false }
    return true
  }
  function fail(batch: UploadBatch, attempt: UploadAttempt, message: string, cancelled = false) {
    if (!current(batch) || batch.attempt !== attempt) return
    releaseAttempt(batch, attempt)
    attempt.controller.abort()
    batch.previews = batch.previews.map(preview => ({ ...preview, status: cancelled ? 'cancelled' : 'failed', error: message }))
    options.onNotice(cancelled ? '已取消本次上传' : message === timeoutMessage ? '上传等待超时，可在素材块重新上传或移除。' : '上传未完成，请在素材块查看原因并重试。')
    publish()
  }
  function place(batch: UploadBatch) {
    if (!current(batch) || !batch.assets || batch.dragging.size) return
    const positions = new Map<string, CanvasUploadPosition>()
    batch.assets.forEach((asset, index) => {
      const preview = batch.previews[index]
      if (preview && !positions.has(asset.id)) positions.set(asset.id, { x: preview.x, y: preview.y })
    })
    try { options.onUploaded(batch.assets, batch.target, positions) }
    catch {
      batch.previews = batch.previews.map(preview => ({ ...preview, status: 'failed', error: '素材已上传，但放入画布未完成，请重试或在资产库中查看。' }))
      options.onNotice('素材已上传，但放入画布未完成，请重试或在资产库中查看。')
      publish()
      return
    }
    remove(batch)
    publish()
  }
  async function send(batch: UploadBatch) {
    const controller = new AbortController()
    const attempt: UploadAttempt = { controller, released: false, timer: setTimeout(() => fail(batch, attempt, timeoutMessage), CANVAS_UPLOAD_TIMEOUT_MS) }
    batch.attempt = attempt
    active = attempt
    batch.previews = batch.previews.map(preview => ({ ...preview, status: 'uploading', error: '' }))
    options.onUploading(1)
    publish()
    let abort: () => void = () => {}
    try {
      const cancelled = new Promise<never>((_, reject) => {
        abort = () => reject(new Error('upload_aborted'))
        controller.signal.addEventListener('abort', abort, { once: true })
      })
      const assets = await Promise.race([options.upload(options.dir, batch.files, batch.files.map(file => file.name), 'rename', controller.signal), cancelled])
      if (!current(batch) || batch.attempt !== attempt || controller.signal.aborted) return
      if (!Array.isArray(assets) || assets.length !== batch.files.length || assets.some(asset => !asset?.id || !['img', 'video', 'audio'].includes(asset.kind))) throw new Error('服务器未返回完整素材，请先查看资产库后重新上传')
      batch.assets = assets.map((asset, index) => ({ ...asset, name: batch.files[index].name || asset.name }))
      releaseAttempt(batch, attempt)
      if (batch.dragging.size) {
        batch.previews = batch.previews.map(preview => ({ ...preview, status: 'ready', error: '' }))
        publish()
      } else place(batch)
    } catch (error) {
      if (!current(batch) || batch.attempt !== attempt) return
      fail(batch, attempt, error instanceof Error ? error.message : '上传素材失败')
    } finally {
      controller.signal.removeEventListener('abort', abort)
      releaseAttempt(batch, attempt)
    }
  }
  function start(files: File[], target: CanvasUploadTarget) {
    if (!allowed(target)) return
    const error = canvasMediaError(files)
    if (error) { options.onNotice(error); return }
    const id = `canvas-upload-${++sequence}`
    const batch: UploadBatch = { id, files: [...files], target: { ...target }, previews: [], dragging: new Set() }
    try {
      files.forEach((file, index) => {
        const kind = /\.(png|jpe?g|webp|gif)$/i.test(file.name) ? 'image' : /\.(mp4|webm|mov)$/i.test(file.name) ? 'video' : 'audio'
        batch.previews.push({ id: `${id}-${index}`, batchId: id, name: file.name, kind, url: kind === 'image' ? URL.createObjectURL(file) : '',
          x: target.worldX + (index % 3) * 320, y: target.worldY + Math.floor(index / 3) * 260,
          status: 'uploading', error: '', batchSize: files.length })
      })
    } catch {
      batch.previews.forEach(preview => { if (preview.url) URL.revokeObjectURL(preview.url) })
      options.onNotice('无法读取本地预览，请重新选择素材')
      return
    }
    batches.set(id, batch)
    void send(batch)
  }
  function retry(id: string) {
    const batch = batches.get(id)
    if (batch && allowed(batch.target)) {
      if (batch.assets) place(batch)
      else void send(batch)
    }
  }
  function cancel(id: string) {
    const batch = batches.get(id)
    if (batch?.attempt) fail(batch, batch.attempt, cancelledMessage, true)
  }
  function dismiss(id: string) {
    const batch = batches.get(id)
    if (!batch || batch.attempt) return
    remove(batch)
    publish()
  }
  function find(id: string) {
    for (const batch of batches.values()) {
      const index = batch.previews.findIndex(preview => preview.id === id)
      if (index >= 0 && current(batch)) return { batch, index }
    }
  }
  function beginMove(id: string) {
    const found = find(id)
    if (!found) return
    found.batch.dragging.add(id)
    const preview = found.batch.previews[found.index]
    return { x: preview.x, y: preview.y }
  }
  function move(id: string, position: CanvasUploadPosition) {
    if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) return
    const found = find(id)
    if (!found) return
    // The card paints geometry through a ref, without a render per movement.
    found.batch.previews = found.batch.previews.map((preview, index) => index === found.index ? { ...preview, ...position } : preview)
  }
  function endMove(id: string) {
    const found = find(id)
    if (!found) return
    found.batch.dragging.delete(id)
    if (found.batch.assets) place(found.batch)
    else publish()
  }
  function reset() {
    for (const batch of [...batches.values()]) remove(batch)
    publish()
  }
  return { start, retry, cancel, dismiss, beginMove, move, endMove, reset,
    isBusy: () => active !== undefined,
    activate: () => { alive = true },
    dispose: () => { alive = false; reset() },
  }
}
