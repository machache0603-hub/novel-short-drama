// Retry only operations whose durable intent/checkpoint already makes them
// safe to reconcile. An unknown submission is observed, never sent again.
export const RECOVERY_LIMIT_MS = 180000
export const transientPageCodes = new Set(['page_changed', 'page_connection', 'editor_not_ready', 'node_component_unavailable', 'controls_not_ready', 'connection'])

export function nextRecovery(previous, failure, scope, now = Date.now()) {
  if (!transientPageCodes.has(failure.code)) return null
  const current = previous?.scope === scope ? previous : { scope, startedAt: now, attempts: 0 }
  if (now - current.startedAt >= RECOVERY_LIMIT_MS) return null
  const attempts = current.attempts + 1
  return { ...current, attempts, code: failure.code, step: failure.step || 'check-canvas', referenceNumber: failure.referenceNumber || 0,
    nextAt: Math.min(current.startedAt + RECOVERY_LIMIT_MS, now + Math.min(1000 * 2 ** Math.min(attempts - 1, 4), 10000)) }
}

export function recoveryDelay(local, now = Date.now()) {
  return Math.max(0, (local?.automaticRecovery?.nextAt || 0) - now)
}
