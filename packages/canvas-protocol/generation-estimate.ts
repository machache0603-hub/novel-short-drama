// Display only. The server supplies the average duration; this is not a checkpoint.
export interface GenerationEstimate { key: string; elapsedMs: number; averageMs: number }

export function validGenerationEstimate(value?: GenerationEstimate): value is GenerationEstimate {
  return !!value && typeof value.key === 'string' && value.key.length > 0
    && Number.isSafeInteger(value.elapsedMs) && value.elapsedMs >= 0
    && Number.isSafeInteger(value.averageMs) && value.averageMs > 0
}

export function estimatedGenerationPercent(elapsedMs: number, averageMs: number) {
  if (!Number.isFinite(elapsedMs) || !Number.isFinite(averageMs) || averageMs <= 0) return 0
  return Math.min(99, Math.max(0, Math.floor(99 * (1 - 10 ** (-Math.max(0, elapsedMs) / averageMs)))))
}

export function advanceGenerationPercent(value: GenerationEstimate, anchor: number, current: number, previous = 0) {
  const elapsed = value.elapsedMs + Math.max(0, current - anchor)
  return Math.min(99, Math.max(previous, estimatedGenerationPercent(elapsed, value.averageMs)))
}
