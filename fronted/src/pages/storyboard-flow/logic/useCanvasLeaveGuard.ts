import { useEffect, useRef, useState } from 'react'
import { registerRouteLeaveGuard } from '../../../hooks/routeLeaveGuard'
import { useStableEvent } from './useStableEvent'

type Phase = 'idle' | 'saving' | 'blocked' | 'confirm' | 'leaving'

export function useCanvasLeaveGuard(save: () => Promise<boolean>) {
  const [phase, setPhase] = useState<Phase>('idle')
  const pending = useRef<(() => void | Promise<void>) | null>(null)
  const working = useRef(false)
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
    setPhase('saving')
    try {
      if (await saveLatest()) { await finish(); return }
    } finally { working.current = false }
    setPhase('blocked')
  }
  function request(action: () => void | Promise<void>) {
    if (pending.current) return
    pending.current = action
    void retry()
  }
  const requestLatest = useStableEvent(request)
  useEffect(() => registerRouteLeaveGuard(requestLatest), [requestLatest])

  function cancel() { if (!working.current) { pending.current = null; setPhase('idle') } }
  function askDiscard() { if (!working.current && pending.current) setPhase('confirm') }
  function back() { if (!working.current) setPhase('blocked') }
  function discard() {
    if (working.current || !pending.current || phase !== 'confirm') return
    working.current = true
    void finish()
  }
  return { phase, request, retry, cancel, askDiscard, back, discard }
}
