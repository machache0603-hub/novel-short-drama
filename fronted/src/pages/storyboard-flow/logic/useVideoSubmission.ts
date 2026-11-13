import type { NodeView } from './types'
import type { videoEditorView } from './useVideoEditor'
import type { FlowController } from './useStoryboardFlow'
import type { useVideoComposer } from './useVideoComposer'
import { isCanvasVideoRef } from './videoExecutionAdapters'

// Autosave is deliberately absent: startRunFlow waits for the save queue and
// persists the latest editor draft before submitting. Only a real submission
// locks the button; its synchronous ref guard still prevents double clicks.
export function useVideoSubmission(
  node: Pick<NodeView, 'runDisabled' | 'statusCls' | 'error' | 'videoPaused'> & Partial<Pick<NodeView, 'modelRef' | 'videoSubmitting' | 'videoActivityHint' | 'referenceUploading'>>,
  view: Pick<ReturnType<typeof videoEditorView>, 'canGenerate' | 'generationHint' | 'generationLabel'>,
  flow: Pick<FlowController, 'runStarting' | 'referenceUploading' | 'runActivityHint'>,
  composer: Pick<ReturnType<typeof useVideoComposer>, 'loading' | 'restoring' | 'pastingImages'>,
  referenceError: string,
) {
  const submitting = node.videoSubmitting || flow.runStarting
  const activity = node.videoActivityHint ?? flow.runActivityHint
  const uploading = node.referenceUploading ?? flow.referenceUploading
  const currentRunning = node.statusCls === 'stRunning' || node.statusCls === 'stQueued'
  const waiting = submitting ? '正在保存并提交视频任务，请稍候。'
    : node.videoPaused ? isCanvasVideoRef(node.modelRef ?? '') ? '请先在原 EXE 辅助程序或 Chrome 桥接页面处理，再在任务块继续核对或结束等待。' : '当前任务已暂停；请在任务块结束本次任务后重新发送，或在浏览器扩展中继续检查。'
    : node.runDisabled ? (currentRunning
      ? '当前视频正在生成，请等待完成。' : activity || '当前画布还有任务正在运行，请等待完成后再生成。')
    : activity ? activity
    : uploading || composer.pastingImages ? '参考素材正在上传，请等待完成后再生成。'
    : composer.loading ? '正在读取任务正文，请稍候。'
    : composer.restoring ? '正在恢复任务正文，请稍候。' : ''
  const statusLabel = submitting ? '正在提交'
    : node.videoPaused ? '已暂停'
    : node.runDisabled ? currentRunning ? '生成中' : '等待其他任务'
    : activity ? '等待其他任务'
    : uploading || composer.pastingImages ? '上传素材中'
    : composer.loading ? '读取正文中'
    : composer.restoring ? '恢复正文中' : ''
  const blocked = referenceError || (!view.canGenerate ? view.generationHint : '')
  const reason = waiting || blocked
  return {
    disabled: !!reason,
    label: submitting ? '提交中…' : view.generationLabel,
    hint: reason || view.generationHint,
    notice: reason || node.error,
    noticeKind: waiting ? 'status' as const : 'error' as const,
    statusLabel,
    cardMessage: submitting || currentRunning || node.videoPaused || node.statusCls === 'stFailed' && !!node.error ? '' : reason,
    submitting,
    canChangeMode: !submitting && !node.runDisabled && !activity && !uploading,
  }
}
