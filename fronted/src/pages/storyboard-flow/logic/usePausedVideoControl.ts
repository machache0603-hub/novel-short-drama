import { useRef, useState } from 'react'
import type { NodeView } from './types'

export function usePausedVideoControl(node: NodeView, onStop?: (id: string) => Promise<void>, onRetry?: (id: string, runId: string) => Promise<void>) {
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function stop() {
    if (pending.current || node.statePreview) return
    const retry = node.videoReviewRejected && node.videoRetryRunId && onRetry
    if (!retry && (!(node.videoPaused || node.videoStopLabel) || !onStop)) return
    pending.current = true
    setBusy(true)
    setError('')
    try { if (retry) await onRetry!(node.id, node.videoRetryRunId!); else await onStop!(node.id) }
    catch (err) { setError(`${retry ? '重试提交失败' : '结束失败'}，请重试。${err instanceof Error ? err.message : ''}`) }
    finally { pending.current = false; setBusy(false) }
  }
  async function resume() {
    if (pending.current || node.statePreview || !node.videoResumeRunId || !onRetry) return
    pending.current = true; setBusy(true); setError('')
    try { await onRetry(node.id, node.videoResumeRunId) }
    catch (err) { setError(`继续核对失败，请重试。${err instanceof Error ? err.message : ''}`) }
    finally { pending.current = false; setBusy(false) }
  }
  const available = !!(node.videoPaused || node.videoStopLabel) && !!onStop || node.videoReviewRejected && !!node.videoRetryRunId && !!onRetry
  const actionLabel = node.videoReviewRejected ? busy ? '正在核对…' : node.videoRetryRunId?.startsWith('cv_') ? '选择重试方式' : '重试' : busy ? '正在结束…' : node.videoStopLabel || '结束本次任务'
  return { stop, resume, busy, error, available, resumeLabel: node.videoResumeRunId && onRetry ? '继续核对' : undefined, actionLabel: available || node.statePreview && (node.videoPaused || node.videoReviewRejected) ? actionLabel : undefined }
}
