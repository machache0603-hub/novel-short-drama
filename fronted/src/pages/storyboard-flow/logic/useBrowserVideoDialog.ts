import { useCallback, useEffect, useState } from 'react'
import { createBrowserVideoPairing, listBrowserVideoDevices, revokeBrowserVideoDevice } from '../../../api/browserVideo'
import type { BrowserVideoDevice, BrowserVideoPairing } from '../../../api/browserVideo'

export function useBrowserVideoDialog(onClose: () => void) {
  const setDialogEl = useCallback((el: HTMLElement | null) => { el?.focus({ preventScroll: true }) }, [])
  const [devices, setDevices] = useState<BrowserVideoDevice[]>([])
  const [checkedAt, setCheckedAt] = useState(0)
  const [pairing, setPairing] = useState<BrowserVideoPairing>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => {
    let alive = true
    const load = () => { void listBrowserVideoDevices().then(value => { if (alive) { setDevices(value); setCheckedAt(Date.now()) } }).catch(() => { if (alive) setMessage('读取连接失败，请稍后重试') }) }
    load()
    const timer = window.setInterval(load, 5000)
    return () => { alive = false; window.clearInterval(timer) }
  }, [])
  async function createPairing() {
    setBusy(true); setMessage('')
    try { setPairing(await createBrowserVideoPairing()) } catch (error) { setMessage(error instanceof Error ? error.message : '创建连接码失败') } finally { setBusy(false) }
  }
  async function copyPairing() {
    if (!pairing) return
    try { await navigator.clipboard.writeText(`${window.location.origin}\n${pairing.code}`); setMessage('已复制网站地址和连接码，请粘贴到扩展中') } catch { setMessage('请手动复制下方连接信息') }
  }
  async function revoke(id: string) {
    setBusy(true); setMessage('')
    try { await revokeBrowserVideoDevice(id); setDevices(await listBrowserVideoDevices()) } catch (error) { setMessage(error instanceof Error ? error.message : '解除连接失败') } finally { setBusy(false) }
  }
  return { devices: devices.map(d => ({ ...d, online: checkedAt - Date.parse(d.lastSeen) < 90000,
    canvasURL: /^https:\/\/www\.doubao\.com\/chat\/[0-9]{1,64}$/.test(d.canvasCache?.url ?? '') ? d.canvasCache?.url : '',
    canvasUpdatedAt: d.canvasCache?.updatedAt ? new Date(d.canvasCache.updatedAt).toLocaleString('zh-CN') : '',
  })), pairing, busy, message,
    connection: pairing ? `${window.location.origin}\n${pairing.code}` : '', createPairing, copyPairing, revoke, onClose, setDialogEl,
    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
      event.stopPropagation()
      if (event.key === 'Escape') onClose()
      if (event.key !== 'Tab') return
      const items = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],textarea')]
      if (event.shiftKey && (document.activeElement === items[0] || document.activeElement?.getAttribute('role') === 'dialog')) { event.preventDefault(); items.at(-1)?.focus() }
      else if (!event.shiftKey && document.activeElement === items.at(-1)) { event.preventDefault(); items[0]?.focus() }
    },
  }
}
