import { useState } from 'react'
import { mediaCacheCommand } from '../../../utils/mediaCache'
import { isAdminView } from '../../../utils/adminView'
type PickerWindow = Window & { showOpenFilePicker?: (options: { multiple: boolean }) => Promise<FileSystemFileHandle[]> }
export function useLocalMediaLink(assetId: string) {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('')
  const supported = typeof window !== 'undefined' && !isAdminView() && !!(window as PickerWindow).showOpenFilePicker && 'serviceWorker' in navigator
  async function associate() {
    if(busy || !supported) return
    setMessage('');setBusy(true)
    try {
      const [handle] = await (window as PickerWindow).showOpenFilePicker!({ multiple:false })
      if(!handle) return
      setMessage('正在校验文件内容…')
      await mediaCacheCommand('bind', { assetId,handle })
      setMessage('已关联，下次打开优先读取本地文件')
    } catch(e) { if(!(e instanceof DOMException && e.name==='AbortError')) setMessage(e instanceof Error?e.message:'关联失败，请重试') }
    finally { setBusy(false) }
  }
  return {busy,message,supported,associate}
}
