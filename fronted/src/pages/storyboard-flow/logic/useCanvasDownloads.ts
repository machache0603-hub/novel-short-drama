import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type SyntheticEvent } from 'react'
import { assetDownloadUrl, openAssetContent } from '../../../api/asset'
import { saveFileName, savePickerOptions, writeAssetStream, type CanvasSaveTarget } from './canvasSaveFile'

import { createDownloadHistory } from './downloadHistory'
import { isAdminView } from '../../../utils/adminView'
import { rememberSavedMedia } from '../../../utils/mediaCache'

type SaveKind = 'choosing' | 'saving' | 'saved' | 'browser' | 'error'
interface SaveTask { id: number; assetId: string; kind: SaveKind; message: string }
interface SaveJob { target: CanvasSaveTarget; controller: AbortController; stage: 'choosing' | 'saving' }
function active(kind: SaveKind) { return kind === 'choosing' || kind === 'saving' }
export function useCanvasDownloads() {
  const [history] = useState(() => createDownloadHistory(isAdminView()))
  useEffect(() => {
    const controller = new AbortController()
    const refresh = () => { if (document.visibilityState !== 'hidden') void history.reload(controller.signal) }
    refresh()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    const timer = window.setInterval(refresh, 30000)
    return () => { controller.abort(); window.clearInterval(timer); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh) }
  }, [history])
  const [tasks, setTasks] = useState<SaveTask[]>([])
  const [fallback, setFallback] = useState<{ id: number; target: CanvasSaveTarget } | null>(null)
  const [filename, setFilename] = useState('')
  const [fallbackError, setFallbackError] = useState('')
  const [statusHost, setStatusHost] = useState<HTMLElement | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const jobs = useRef(new Map<number, SaveJob>())
  const picker = useRef<number | null>(null), sequence = useRef(0), alive = useRef(true)
  const statusEl = useRef<HTMLDivElement | null>(null)
  const hasTasks = tasks.length > 0
  useEffect(() => {
    alive.current = true
    const activeJobs = jobs.current
    return () => { alive.current = false; for (const job of activeJobs.values()) job.controller.abort(); activeJobs.clear() }
  }, [])
  useEffect(() => { if (hasTasks && !fallback) statusEl.current?.showPopover?.(); else statusEl.current?.hidePopover?.() }, [hasTasks, fallback, statusHost])
  // Keep the download controls usable inside native fullscreen dialogs.
  useEffect(() => {
    if (!hasTasks) return
    const observer = new MutationObserver(() => setStatusHost(document.querySelector<HTMLElement>('dialog[open]:not([data-canvas-save-dialog])')))
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] })
    return () => observer.disconnect()
  }, [hasTasks])
  const setStatusEl = useCallback((element: HTMLDivElement | null) => { statusEl.current = element }, [])
  const setDialogEl = useCallback((element: HTMLDialogElement | null) => { if (element && !element.open) element.showModal() }, [])
  const isBusy = useCallback((assetId?: string) => pickerOpen || tasks.some(task => task.assetId === assetId && active(task.kind)), [pickerOpen, tasks])
  function current(id: number, job: SaveJob) { return alive.current && jobs.current.get(id) === job && !job.controller.signal.aborted }
  function update(id: number, value: Pick<SaveTask, 'kind' | 'message'>) {
    if (alive.current) setTasks(previous => previous.map(task => task.id === id ? { ...task, ...value } : task))
  }
  function releasePicker(id: number) {
    if (picker.current !== id) return
    picker.current = null
    if (alive.current) setPickerOpen(false)
  }
  function start(target: CanvasSaveTarget) {
    if (picker.current !== null || !target.assetId || [...jobs.current.values()].some(job => job.target.assetId === target.assetId)) return
    const id = ++sequence.current, job: SaveJob = { target: { ...target }, controller: new AbortController(), stage: 'choosing' }
    jobs.current.set(id, job); picker.current = id; setPickerOpen(true)
    setStatusHost(document.querySelector<HTMLElement>('dialog[open]:not([data-canvas-save-dialog])'))
    setFallbackError('')
    setTasks(previous => [...previous.filter(task => active(task.kind) || task.assetId !== target.assetId).filter((task, index, list) => active(task.kind) || index >= list.length - 19), { id, assetId: target.assetId, kind: 'choosing', message: `请选择 ${saveFileName(target)} 的保存位置…` }])
    if (!window.showSaveFilePicker) { setFallback({ id, target: job.target }); setFilename(saveFileName(target)); return }
    // Keep the picker in the click stack. Only choosing a path is exclusive;
    // every accepted file has its own transfer and cancellation controller.
    try { void saveSelected(window.showSaveFilePicker(savePickerOptions(target)), id, job) }
    catch (error) { releasePicker(id); finishError(error, id, job) }
  }
  async function saved(id: number, job: SaveJob, version: string, kind: 'saved' | 'browser', message: string) {
    if (!current(id, job)) return
    jobs.current.delete(id)
    update(id, { kind, message })
    const synced = await history.record(job.target.assetId, version, kind)
    update(id, { kind, message: message + (synced ? '' : '；下载标记同步失败，将自动重试') })
  }
  async function saveSelected(selected: Promise<FileSystemFileHandle>, id: number, job: SaveJob) {
    try {
      const handle = await selected
      releasePicker(id)
      if (!current(id, job)) return
      job.stage = 'saving'
      const name = handle.name || saveFileName(job.target)
      update(id, { kind: 'saving', message: `正在保存 ${name}…` })
      const response = await openAssetContent(job.target.assetId, job.controller.signal, false, job.target)
      await writeAssetStream(response, handle, job.controller.signal)
      // File close is the save completion boundary. Optional local validation
      // can be slow and must not leave a successfully saved file as "saving".
      await saved(id, job, response.headers.get('X-Asset-Version') ?? '', 'saved', `已保存 ${name}`)
      if (!alive.current) return
      const linked = await rememberSavedMedia(job.target.assetId, handle, response)
      if (linked && alive.current) setTasks(previous => previous.map(task => task.id === id && task.kind === 'saved' ? { ...task, message: `${task.message} · 下次优先读取本地文件` } : task))
    } catch (error) { finishError(error, id, job) }
    finally { releasePicker(id) }
  }
  function finishError(error: unknown, id: number, job: SaveJob) {
    if (!current(id, job)) return
    jobs.current.delete(id)
    if (error instanceof DOMException && error.name === 'AbortError') { setTasks(previous => previous.filter(task => task.id !== id)); return }
    update(id, { kind: 'error', message: `${saveFileName(job.target)} 保存失败：${error instanceof Error ? error.message : '请重试'}` })
  }
  function cancel(id: number) {
    jobs.current.get(id)?.controller.abort(); jobs.current.delete(id)
    setTasks(previous => previous.filter(task => task.id !== id))
    if (fallback?.id === id) { releasePicker(id); setFallback(null); setFallbackError('') }
  }
  function cancelFallback() { if (fallback) cancel(fallback.id) }
  function onCancel(event: SyntheticEvent) { event.preventDefault(); event.stopPropagation(); cancelFallback() }
  function onKeyDown(event: KeyboardEvent) { event.stopPropagation() }
  async function confirmFallback(event: FormEvent) {
    event.preventDefault()
    if (!fallback) return
    if (!filename.trim()) { setFallbackError('请填写文件名'); return }
    const { id } = fallback, job = jobs.current.get(id)
    if (!job || job.stage !== 'choosing') return
    const name = saveFileName(job.target, filename)
    job.stage = 'saving'
    setFallback(null); setFallbackError(''); releasePicker(id)
    update(id, { kind: 'saving', message: `正在准备下载 ${name}…` })
    try {
      // Probe only one byte. Do not buffer a video or wait for its browser download.
      const probe = await openAssetContent(job.target.assetId, job.controller.signal, true, job.target)
      await probe.body?.cancel()
      if (!current(id, job)) return
      const link = document.createElement('a')
      link.href = assetDownloadUrl(job.target.assetId, name); link.download = name
      document.body.appendChild(link); link.click(); link.remove()
      await saved(id, job, probe.headers.get('X-Asset-Version') ?? '', 'browser', `${name} 已交给浏览器下载，请在浏览器下载列表查看结果`)
    } catch (error) { finishError(error, id, job) }
  }
  return { history, start, isBusy, tasks: tasks.map(task => ({ ...task, active: active(task.kind) })), activeCount: tasks.filter(task => active(task.kind)).length,
    statusHost, fallback, filename, setFilename, fallbackError, cancel, cancelFallback, confirmFallback, onCancel, onKeyDown, setDialogEl, setStatusEl }
}
export type CanvasDownloads = ReturnType<typeof useCanvasDownloads>
