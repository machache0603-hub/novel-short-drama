import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { createCanvasVideoPairing, disconnectCanvasVideoDevice, listCanvasVideoDevices } from '../../../api/canvasVideo'
import type { CanvasVideoDevice, CanvasVideoPairing } from '../../../api/canvasVideo'
import { canvasVideoConnection, canvasVideoOnline, canvasVideoRuntimeLabel } from './videoExecutionAdapters'
import { canvasConnectionDisconnectConfirmed, canvasConnectionJobPhase, canvasConnectionLabel, canvasConnectionPending } from './canvasVideoConnectionState'

export function useCanvasVideoDialog(onClose: () => void) {
  const dialog = useRef<HTMLElement | null>(null)
  const alive = useRef(true)
  const revision = useRef(0)
  const pending = useRef(false)
  const disconnected = useRef(new Set<string>())
  const setDialogEl = useCallback((el: HTMLElement | null) => { dialog.current = el; el?.focus({ preventScroll: true }) }, [])
  const [devices, setDevices] = useState<CanvasVideoDevice[]>([])
  const [checkedAt, setCheckedAt] = useState(0)
  const [pairing, setPairing] = useState<CanvasVideoPairing>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [selectedDevice, setSelectedDevice] = useState<string>()
  const [activeDevice, setActiveDevice] = useState<string>()
  const [deviceFeedback, setDeviceFeedback] = useState<{ id: string; message: string; tone: 'pending' | 'error' }>()
  const setConfirmationEl = useCallback((el: HTMLElement | null) => { el?.focus({ preventScroll: true }) }, [])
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
        if (!cancelled && revision.current === current) { setDevices(value.filter(device => !disconnected.current.has(device.id) && device.state !== 'revoked')); setCheckedAt(Date.now()) }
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
  function revoke(id: string) {
    if (pending.current) return
    setSelectedDevice(id); setDeviceFeedback(undefined); setMessage('')
  }
  function cancelDisconnect() {
    if (pending.current) return
    const id = selectedDevice
    setSelectedDevice(undefined)
    if (id) window.requestAnimationFrame(() => document.getElementById('canvas-disconnect-' + id)?.focus({ preventScroll: true }))
  }
  async function confirmDisconnect(stopTasks: boolean) {
    const id = selectedDevice
    if (!id || !devices.some(device => device.id === id)) return
    if (pending.current) return
    pending.current = true; revision.current++; setBusy(true); setActiveDevice(id); setMessage('')
    setDeviceFeedback({ id, tone: 'pending', message: stopTasks ? '正在停止关联任务并解除连接，请稍候…' : '正在解除连接，请稍候…' })
    let failed = false
    try {
      const result = await disconnectCanvasVideoDevice(id, stopTasks)
      if (!canvasConnectionDisconnectConfirmed(id, result)) throw new Error('尚未确认解除结果，原记录仍保留。请稍后查看连接状态。')
      disconnected.current.add(id)
      if (alive.current) {
        setDevices(previous => previous.filter(device => device.id !== id)); setSelectedDevice(undefined); setDeviceFeedback(undefined)
        setMessage(stopTasks ? '已停止该连接的本站任务并解除连接。客户端联网核对后会同步为已解绑；已受理的上游生成可能继续，原记录仍保留。' : '已解除客户端连接。客户端联网核对后会同步为已解绑，原任务和会话记录仍保留。')
        window.requestAnimationFrame(() => {
          if (!alive.current) return
          const notice = document.getElementById('canvas-connection-message')
          notice?.scrollIntoView({ block: 'nearest' }); notice?.focus({ preventScroll: true })
        })
      }
    } catch (error) {
      failed = true
      if (alive.current) setDeviceFeedback({ id, tone: 'error', message: error instanceof Error ? error.message : '解除连接失败，请稍后重试；原任务记录仍保留。' })
      // A task can appear between the list read and confirmation. Read the
      // latest blockers without retrying or escalating to a stopping request.
      try {
        const value = await listCanvasVideoDevices()
        if (alive.current) { setDevices(value.filter(device => !disconnected.current.has(device.id) && device.state !== 'revoked')); setCheckedAt(Date.now()) }
      } catch { /* Keep the specific action failure and its original row. */ }
    } finally {
      pending.current = false
      if (alive.current) {
        setBusy(false); setActiveDevice(undefined)
        if (failed) window.requestAnimationFrame(() => {
          if (!alive.current) return
          const notice = document.getElementById('canvas-connection-feedback-' + id)
          notice?.scrollIntoView({ block: 'nearest' }); notice?.focus({ preventScroll: true })
        })
      }
    }
  }
  function onKeyDown(event: KeyboardEvent) {
    event.stopPropagation()
    if (event.key === 'Escape') { event.preventDefault(); if (selectedDevice && !busy) cancelDisconnect(); else if (!busy) onClose(); return }
    if (event.key !== 'Tab') return
    const items = [...dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],textarea') ?? []].filter(el => el.getClientRects().length > 0)
    const first = items[0], last = items.at(-1)
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) { event.preventDefault(); first?.focus() }
  }
  return { setDialogEl, setConfirmationEl, onClose, onKeyDown, busy, message, pairing, createPairing, copyPairing, revoke, cancelDisconnect, confirmDisconnect, selectedDevice, activeDevice, deviceFeedback,
    connection: pairing ? canvasVideoConnection(window.location.origin, pairing.code) : '',
    devices: devices.map(device => {
      const online = canvasVideoOnline(device.lastSeen, checkedAt)
      const pending = canvasConnectionPending(device)
      return { ...device, runtimeLabel: canvasVideoRuntimeLabel(device.runtime), online, stateLabel: canvasConnectionLabel(device, online), shortId: device.id.slice(-8), pending: { ...pending, jobs: pending.jobs.map(job => ({ ...job, phaseLabel: canvasConnectionJobPhase(job.phase) })) } }
    }),
  }
}
