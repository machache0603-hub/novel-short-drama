import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { createCanvasVideoPairing, listCanvasVideoDevices, revokeCanvasVideoDevice } from '../../../api/canvasVideo'
import type { CanvasVideoDevice, CanvasVideoPairing } from '../../../api/canvasVideo'
import { canvasVideoConnection, canvasVideoOnline, canvasVideoRuntimeLabel } from './videoExecutionAdapters'

export function useCanvasVideoDialog(onClose: () => void) {
  const dialog = useRef<HTMLElement | null>(null)
  const alive = useRef(true)
  const revision = useRef(0)
  const pending = useRef(false)
  const setDialogEl = useCallback((el: HTMLElement | null) => { dialog.current = el; el?.focus({ preventScroll: true }) }, [])
  const [devices, setDevices] = useState<CanvasVideoDevice[]>([])
  const [checkedAt, setCheckedAt] = useState(0)
  const [pairing, setPairing] = useState<CanvasVideoPairing>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => {
    alive.current = true
    const previous = document.activeElement
    let cancelled = false
    const focusFrame = window.requestAnimationFrame(() => { if (!cancelled) dialog.current?.focus({ preventScroll: true }) })
    let loading = false
    const load = async () => {
      if (loading || pending.current) return
      loading = true
      const current = revision.current
      try {
        const value = await listCanvasVideoDevices()
        if (!cancelled && revision.current === current) { setDevices(value); setCheckedAt(Date.now()) }
      } catch { if (!cancelled && revision.current === current) setMessage('读取客户端连接失败，请稍后重试。') }
      finally { loading = false }
    }
    void load()
    const timer = window.setInterval(load, 5000)
    return () => { cancelled = true; alive.current = false; window.cancelAnimationFrame(focusFrame); window.clearInterval(timer); if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true }) }
  }, [])

  async function createPairing() {
    if (pending.current) return
    pending.current = true; revision.current++; setBusy(true); setMessage('')
    try { const result = await createCanvasVideoPairing(); if (alive.current) setPairing(result) }
    catch (error) { if (alive.current) setMessage(error instanceof Error ? error.message : '创建连接码失败。') }
    finally { pending.current = false; if (alive.current) setBusy(false) }
  }
  async function copyPairing() {
    if (!pairing) return
    try { await navigator.clipboard.writeText(canvasVideoConnection(window.location.origin, pairing.code)); if (alive.current) setMessage('已复制，请粘贴到 EXE 辅助程序或 Chrome 桥接扩展。') }
    catch { if (alive.current) setMessage('复制失败，请手动复制上方连接信息。') }
  }
  async function revoke(id: string) {
    if (pending.current) return
    pending.current = true; revision.current++; setBusy(true); setMessage('')
    try { await revokeCanvasVideoDevice(id); if (alive.current) { setDevices(previous => previous.filter(device => device.id !== id)); setMessage('已解除客户端连接。') } }
    catch (error) { if (alive.current) setMessage(error instanceof Error ? error.message : '解除连接失败。') }
    finally { pending.current = false; if (alive.current) setBusy(false) }
  }
  function onKeyDown(event: KeyboardEvent) {
    event.stopPropagation()
    if (event.key === 'Escape') { event.preventDefault(); onClose(); return }
    if (event.key !== 'Tab') return
    const items = [...dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],textarea') ?? []].filter(el => el.getClientRects().length > 0)
    const first = items[0], last = items.at(-1)
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) { event.preventDefault(); first?.focus() }
  }
  return { setDialogEl, onClose, onKeyDown, busy, message, pairing, createPairing, copyPairing, revoke,
    connection: pairing ? canvasVideoConnection(window.location.origin, pairing.code) : '',
    devices: devices.map(device => ({ ...device, runtimeLabel: canvasVideoRuntimeLabel(device.runtime), online: canvasVideoOnline(device.lastSeen, checkedAt) })),
  }
}
