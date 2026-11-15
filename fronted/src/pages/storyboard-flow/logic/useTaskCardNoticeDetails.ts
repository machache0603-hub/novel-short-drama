import { useState } from 'react'
import type { TaskNoticeDetails } from './canvasUploadNotice'
import type { TaskCardMessage } from './taskCardFeedback'

export function useTaskCardNoticeDetails(label: string, message: string | undefined, tone: TaskCardMessage['tone'], details: TaskNoticeDetails | undefined, hasHelp: boolean) {
  if (details) return details
  if (!message || hasHelp || tone !== 'error' && tone !== 'paused') return undefined
  return { title: `${label}详情`, lines: [message] }
}

export function useTaskCardDetailsDialog() {
  const [open, setOpen] = useState(false)
  function show() { setOpen(true) }
  function close() { setOpen(false) }
  return { open, show, close }
}
