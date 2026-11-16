import type { TaskCardMessage } from './taskCardFeedback'

export interface TaskNoticeActions {
  actionLabel?: string
  actionDisabled?: boolean
  onAction?: () => void
  secondaryActionLabel?: string
  onSecondaryAction?: () => void
}
export interface TaskCardNoticeProps extends TaskCardMessage, TaskNoticeActions { priority?: 1 | 2 }

export function taskNoticePresentation(notice: TaskCardMessage, progress?: number) {
  const lines = [...new Set([notice.message, ...(notice.details?.lines ?? [])].filter((line): line is string => !!line))]
  const label = notice.queue ? `${notice.label} ${notice.queue}` : notice.label
  const progressVisible = progress != null && !(notice.compactProgress && notice.progressKind === 'upload')
  const uploadCount = notice.progressKind === 'upload' ? /^上传素材 (\d+\/\d+)$/.exec(notice.label)?.[1] : undefined
  return {
    lines,
    label,
    accessibleLabel: [label, progressVisible ? `${progress}%` : undefined, notice.subject, ...lines].filter(Boolean).join('：'),
    progressVisible,
    compactCounter: notice.queue || uploadCount,
    progressRing: progress == null ? undefined : `${Math.max(0, Math.min(100, progress))} 100`,
  }
}

// 仅浮层打开时测量一次；视口像素不受画布缩放或卡片 contain 裁切影响。
export function taskNoticePosition(anchor: { left: number; right: number; top: number; bottom: number }, panel: { width: number; height: number }, viewport: { width: number; height: number }) {
  const gap = 10
  const width = Math.min(panel.width, Math.max(0, viewport.width - gap * 2))
  const viewportRoom = Math.max(0, Math.min(480, viewport.height - gap * 2))
  const rightFits = anchor.right + gap + width <= viewport.width - gap
  const leftFits = anchor.left - gap - width >= gap
  const above = Math.max(0, anchor.top - gap * 2)
  const below = Math.max(0, viewport.height - anchor.bottom - gap * 2)
  const sideFits = rightFits || leftFits
  const maxHeight = sideFits ? viewportRoom : Math.min(viewportRoom, Math.max(above, below))
  const height = Math.min(panel.height, maxHeight)
  const point = sideFits
    ? { x: rightFits ? anchor.right + gap : anchor.left - width - gap, y: anchor.bottom - height }
    : { x: anchor.right - width, y: above >= below ? anchor.top - gap - height : anchor.bottom + gap }
  return {
    x: Math.max(gap, Math.min(point.x, viewport.width - width - gap)),
    y: Math.max(gap, Math.min(point.y, viewport.height - height - gap)),
    maxHeight,
  }
}
