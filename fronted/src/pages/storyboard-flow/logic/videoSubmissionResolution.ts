import { ApiError } from '../../../api/http'
import type { ApiVideoSubmission, ApiVideoSubmissionResolution } from '../../../api/workflow'
import { VideoSubmissionPendingError } from './videoSubmissionJournal'

export const VIDEO_SUBMISSION_REVIEW_MESSAGE = '原提交状态待核对。请打开任务编辑器，再次点击发送核对；确认原提交未受理后才会继续本次操作。'

interface PreviousSubmissionOptions {
  submissionId: string
  current: () => boolean
  read: () => Promise<ApiVideoSubmission>
  resolve: () => Promise<ApiVideoSubmissionResolution>
  clear: () => void
  hasPending: () => boolean
}
type PreviousSubmissionResult = { kind: 'stale' | 'closed' } | { kind: 'receipt'; submission: ApiVideoSubmission }

// 仅由本次明确的发送/重试调用。刷新恢复不能封存编号，也不能重新派发生成。
export async function resolvePreviousVideoSubmission(options: PreviousSubmissionOptions): Promise<PreviousSubmissionResult> {
  let submission: ApiVideoSubmission
  try { submission = await options.read() }
  catch (error) {
    if (!options.current()) return { kind: 'stale' }
    if (!(error instanceof ApiError) || error.status !== 404 || error.code !== 60051) throw error
    const resolution = await options.resolve()
    if (!options.current()) return { kind: 'stale' }
    if (resolution.submission?.submissionId !== options.submissionId) throw new VideoSubmissionPendingError('原提交核对回执编号不匹配，已保留原记录。请稍后重新核对。')
    if (resolution.closed === true) {
      if (resolution.submission.status !== 'failed' || resolution.submission.runId) throw new VideoSubmissionPendingError('原提交尚未确认安全关闭，已保留原记录。请稍后重新核对。')
      options.clear()
      if (options.hasPending()) throw new VideoSubmissionPendingError('本机原提交记录尚未清除，已停止新提交。请保留此页面并检查浏览器存储。')
      return { kind: 'closed' }
    }
    if (resolution.closed !== false) throw new VideoSubmissionPendingError(VIDEO_SUBMISSION_REVIEW_MESSAGE)
    submission = resolution.submission
  }
  if (!options.current()) return { kind: 'stale' }
  return { kind: 'receipt', submission }
}
