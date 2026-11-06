import { useRef, useState } from 'react'
import type { NodeView } from './types'

export function usePausedVideoControl(node: NodeView, onStop?: (id: string) => Promise<void>) {
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function stop() {
    if (!node.videoPaused || !onStop || pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try { await onStop(node.id) }
    catch (err) { setError(`结束失败，请重试。${err instanceof Error ? err.message : ''}`) }
    finally { pending.current = false; setBusy(false) }
  }
  return { stop, busy, error, available: node.videoPaused && !!onStop }
}
