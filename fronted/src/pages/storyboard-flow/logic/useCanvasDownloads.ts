import { useCallback, useEffect, useRef, useState } from 'react'
import { assetDownloadUrl, prepareAssetDownload } from '../../../api/asset'
import { saveFileName, type CanvasSaveTarget } from './canvasSaveFile'
import { createDownloadHistory } from './downloadHistory'
import { isAdminView } from '../../../utils/adminView'

export function useCanvasDownloads(onError: (message: string) => void) {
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

  // Only the lightweight permission check belongs to the page. Once handed
  // over, the browser owns transfer progress, cancellation and the save path.
  const preparing = useRef(new Map<string, AbortController>())
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    const requests = preparing.current
    return () => { for (const controller of requests.values()) controller.abort(); requests.clear() }
  }, [])
  const isBusy = useCallback((assetId?: string) => !!assetId && pending.has(assetId), [pending])

  async function start(target: CanvasSaveTarget) {
    const { assetId } = target
    if (!assetId || preparing.current.has(assetId)) return
    const controller = new AbortController(), name = saveFileName(target)
    preparing.current.set(assetId, controller)
    setPending(new Set(preparing.current.keys()))
    try {
      const version = await prepareAssetDownload(assetId, AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]), target)
      if (controller.signal.aborted || preparing.current.get(assetId) !== controller) return
      const link = document.createElement('a')
      link.href = assetDownloadUrl(assetId, name)
      link.download = name
      document.body.appendChild(link)
      try { link.click() } finally { link.remove() }
      // A browser download is not proof that a file was saved or is locally
      // accessible. Never create a file binding or a "saved" receipt here.
      void history.record(assetId, version, 'browser')
    } catch (error) {
      if (!controller.signal.aborted) onError(`${name} 下载失败：${error instanceof DOMException && error.name === 'TimeoutError' ? '准备下载超时，请重试' : error instanceof Error ? error.message : '请重试'}`)
    } finally {
      if (preparing.current.get(assetId) === controller) {
        preparing.current.delete(assetId)
        setPending(new Set(preparing.current.keys()))
      }
    }
  }
  return { history, start, isBusy }
}
