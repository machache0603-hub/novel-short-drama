import { useRef, useState, type FocusEvent, type KeyboardEvent } from 'react'
import type { BatchGroupAction } from './canvasBatchProgress'
import type { GroupView } from './workflowGroups'

export type GroupBatchControl = 'pause' | 'resume' | 'cancel' | 'end-review'
// 处理中的批次多出状态、暂停与取消按钮；窄分组时允许标题栏伸出组框，避免换行压住任务。
const ACTIVE_BATCH_HEADER_MIN_WIDTH = 460

export function useGroupFrame(group: GroupView, onRename: (id: string, name: string) => void, batch?: BatchGroupAction, onControl?: (id: string, action: GroupBatchControl) => void) {
  const { id, name } = group
  const [confirming, setConfirming] = useState<'cancel' | 'end-review' | null>(null)
  const timer = useRef(0)
  function onNameBlur(event: FocusEvent<HTMLInputElement>) {
    const value = event.currentTarget.value.trim()
    if (!value) event.currentTarget.value = name
    else if (value !== name) onRename(id, value)
  }
  function onNameKey(event: KeyboardEvent<HTMLInputElement>) {
    event.stopPropagation()
    if (event.key === 'Enter') event.currentTarget.blur()
    if (event.key === 'Escape') { event.currentTarget.value = name; event.currentTarget.blur() }
  }
  // 取消与结束等待都需要再点一次确认，4 秒内不确认自动复原。
  function confirmThen(action: 'cancel' | 'end-review') {
    window.clearTimeout(timer.current)
    if (confirming !== action) { setConfirming(action); timer.current = window.setTimeout(() => setConfirming(null), 4000); return }
    setConfirming(null)
    onControl?.(id, action)
  }
  const headerWidth = batch?.active && !group.collapsed ? Math.max(group.width - 16, ACTIVE_BATCH_HEADER_MIN_WIDTH) : group.width - 16
  return { onNameKey, onNameBlur, onCancel: () => confirmThen('cancel'), onEndReview: () => confirmThen('end-review'), confirmCancel: confirming === 'cancel', confirmEndReview: confirming === 'end-review', headerWidth, onPause: () => onControl?.(id, 'pause'), onResume: () => onControl?.(id, 'resume') }
}
