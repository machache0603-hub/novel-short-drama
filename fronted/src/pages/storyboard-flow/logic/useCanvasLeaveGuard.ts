import { useEffect, useRef, useState } from 'react'
import { registerRouteLeaveGuard } from '../../../hooks/routeLeaveGuard'
import { useStableEvent } from './useStableEvent'

type Phase = 'idle' | 'saving' | 'blocked' | 'confirm' | 'leaving'

export function useCanvasLeaveGuard(save: () => Promise<boolean>, saving: boolean) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [slowSave, setSlowSave] = useState(false)
  const pending = useRef<(() => void | Promise<void>) | null>(null)
  const working = useRef(false)
  const saveDelay = useRef<number | undefined>(undefined)
  const saveLatest = useStableEvent(save)

  async function finish() {
    const action = pending.current
    setPhase('leaving')
    try { await action?.() }
    finally { pending.current = null; working.current = false; setPhase('idle') }
  }
  async function retry() {
    if (!pending.current || working.current) return
    working.current = true
    setSlowSave(false)
    setPhase('saving')
    // 仅推迟提示，不推迟保存或切换；实际保存已结束时由 saving 再兜底隐藏。
    const timer = window.setTimeout(() => setSlowSave(true), 200)
    saveDelay.current = timer
    try {
      const saved = await saveLatest()
      window.clearTimeout(timer)
      if (saved) { await finish(); return }
    } finally {
      window.clearTimeout(timer)
      if (saveDelay.current === timer) saveDelay.current = undefined
      working.current = false
    }
    setPhase('blocked')
  }
  function request(action: () => void | Promise<void>) {
    if (pending.current) return
    pending.current = action
    void retry()
  }
  const requestLatest = useStableEvent(request)
  useEffect(() => {
    const unregister = registerRouteLeaveGuard(requestLatest)
    return () => { unregister(); window.clearTimeout(saveDelay.current) }
  }, [requestLatest])

  function cancel() { if (!working.current) { pending.current = null; setPhase('idle') } }
  function askDiscard() { if (!working.current && pending.current) setPhase('confirm') }
  function back() { if (!working.current) setPhase('blocked') }
  function discard() {
    if (working.current || !pending.current || phase !== 'confirm') return
    working.current = true
    void finish()
  }
  const showDialog = phase === 'blocked' || phase === 'confirm' || phase === 'saving' && saving && slowSave
  return { phase, showDialog, request, retry, cancel, askDiscard, back, discard }
}
