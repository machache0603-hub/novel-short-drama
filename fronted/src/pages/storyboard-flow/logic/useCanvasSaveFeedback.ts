import { useRef, useState } from 'react'
import { ApiError } from '../../../api/http'

const IMAGE_SAVE_FAILURE = '保存失败，图片任务版本状态异常，请刷新画布；仍失败请联系客服'

export function useCanvasSaveFeedback() {
  const [saveFailure, setSaveFailure] = useState('')
  const episode = useRef({ workflowId: '', failed: false })

  function resetSaveFailure(workflowId: string) {
    episode.current = { workflowId, failed: false }
    setSaveFailure('')
  }
  function reportSaveFailure(workflowId: string, error: unknown) {
    if (!(error instanceof ApiError) || error.code !== 60023) return false
    if (episode.current.workflowId === workflowId && !episode.current.failed) {
      episode.current.failed = true
      setSaveFailure(IMAGE_SAVE_FAILURE)
    }
    return true
  }
  function savedSuccessfully(workflowId: string) {
    if (episode.current.workflowId === workflowId && episode.current.failed) resetSaveFailure(workflowId)
  }
  // 关闭只隐藏提示；同一轮失败不再弹出，直到保存成功或重新载入画布。
  function dismissSaveFailure() { setSaveFailure('') }

  return { saveFailure, resetSaveFailure, reportSaveFailure, savedSuccessfully, dismissSaveFailure }
}
