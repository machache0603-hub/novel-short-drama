import { imageErrorCode, imageErrorFromCause, imageErrorNotice, imagePublicMessage, type ImageErrorCode } from '../../../utils/imageErrors'
import type { FlowNode, NodeRun } from './types'
import type { TaskCardMessage } from './taskCardFeedback'

export function imageNotice(code: ImageErrorCode, model = ''): TaskCardMessage {
  return imageErrorNotice(code, model)
}
export function imageMessageFeedback(raw: string | undefined, model = '', suppliedCode?: ImageErrorCode): TaskCardMessage {
  const code = suppliedCode ?? imageErrorCode(raw) ?? 'unknown'
  return { ...imageNotice(code, model), message: imagePublicMessage(raw, code) }
}

export function imageNodeFeedback(node: FlowNode, run?: NodeRun): TaskCardMessage | undefined {
  const state = node.imageGeneration
  const model = state?.model || node.model
  if (state?.paused && state.status === 'running') return imageNotice('paused', model)
  if (state?.status === 'running' && state.notice) {
    const code = imageErrorCode(state.notice, state.noticeCode) ?? 'result_unknown'
    // A retrying delivery is still processing the same image, not a new failure.
    return { ...imageNotice(code, model), tone: 'status', progress: state.progress, progressKind: 'indeterminate' }
  }
  if (state?.status === 'running' || state?.status === 'succeeded') return undefined
  if (state?.status === 'failed') return imageMessageFeedback(state.error, model, imageErrorCode(state.error, state.errorCode))
  if (state?.status === 'stopped') return imageNotice('stopped', model)
  if (run?.status === 'failed' && run.error) return imageNotice(imageErrorCode(run.error, run.errorCode) ?? 'unknown', run.inputSnapshot?.model || node.model)
}

export function imageCauseFeedback(cause: unknown, model: string): TaskCardMessage {
  return imageMessageFeedback(cause instanceof Error ? cause.message : undefined,model,imageErrorFromCause(cause))
}

// Link events must not select, drag or open the task editor. Never prevent the
// browser's native link activation (including keyboard and middle-click).
export function stopHelpLinkEvent(event: { stopPropagation(): void }) { event.stopPropagation() }
