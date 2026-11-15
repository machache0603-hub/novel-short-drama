import { useEffect, useState } from 'react'
import { advanceGenerationPercent, validGenerationEstimate, type GenerationEstimate } from '../../../packages/canvas-protocol/generation-estimate.ts'

export type { GenerationEstimate }

// A card owns its timer. No canvas state or network request changes on a tick.
export function useGenerationEstimate(estimate?: GenerationEstimate, reported?: number) {
  const [display, setDisplay] = useState({ key: '', percent: 0 })
  const key = estimate?.key, elapsedMs = estimate?.elapsedMs, averageMs = estimate?.averageMs
  useEffect(() => {
    const value = { key: key ?? '', elapsedMs: elapsedMs ?? -1, averageMs: averageMs ?? 0 }
    if (!validGenerationEstimate(value)) return
    const anchor = performance.now()
    const timer = setInterval(() => setDisplay(previous => ({ key: value.key,
      percent: advanceGenerationPercent(value, anchor, performance.now(), previous.key === value.key ? previous.percent : 0),
    })), 1000)
    return () => clearInterval(timer)
  }, [key, elapsedMs, averageMs])
  if (!validGenerationEstimate(estimate)) return reported
  return Math.min(99, Math.max(advanceGenerationPercent(estimate, 0, 0),
    Number.isFinite(reported) ? reported! : 0, display.key === estimate.key ? display.percent : 0))
}
