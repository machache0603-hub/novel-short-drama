// Page messages are wakeups only. The worker always re-reads its own bound
// node; no percentage, URL, prompt or command in a page message is trusted.
export function canWatchProgress(job, local) {
  return !!job && job.id === local?.jobId && ['submitting', 'accepted', 'generating'].includes(job.phase)
    && !!local.canvasNodeId && !!local.tabId && !local.errorCode
}

export function validProgressSignal(message, sender, job, local, extensionID) {
  return canWatchProgress(job, local) && sender.id === extensionID && sender.frameId === 0
    && sender.tab?.id === local.tabId && sender.url === (local.canvasSessionURL || local.sessionURL)
    && /^https:\/\/www\.doubao\.com\/chat\/\d+$/.test(sender.url || '')
    && message.jobId === job.id && message.nodeId === local.canvasNodeId
    && typeof local.progressWatchKey === 'string' && message.watchKey === local.progressWatchKey
}
