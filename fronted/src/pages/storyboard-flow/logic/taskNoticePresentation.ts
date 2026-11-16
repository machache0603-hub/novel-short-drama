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

type NoticeBounds = { left: number; right: number; top: number; bottom: number }

export function taskNoticeScale(zoom: number) { return Number.isFinite(zoom) && zoom > 0 ? zoom : 1 }

// 输入、输出均为视口坐标；间距和窗口上限随画布缩放，portal 避免 contain 裁切。
export function taskNoticePosition(anchor: NoticeBounds, panel: { width: number; height: number }, viewport: { width: number; height: number }, card?: NoticeBounds, zoom = 1) {
  const scale = taskNoticeScale(zoom), gap = 10 * scale, inset = 8 * scale
  if (card) {
    const left = Math.max(gap, card.left + inset)
    const right = Math.min(viewport.width - gap, card.right - inset)
    const top = Math.max(gap, card.top + inset)
    const bottom = Math.min(viewport.height - gap, card.bottom - inset)
    const above = Math.max(0, Math.min(bottom, anchor.top - gap) - top)
    const beside = Math.max(0, Math.min(right, anchor.left - gap) - left)
    if (right > left && bottom > top && (above > 0 || beside > 0)) {
      // 小卡片上方空间不足时改放图标左侧，操作按钮仍留在块内。
      const useSide = above < 96 * scale && anchor.top < bottom && beside >= 160 * scale
      const width = Math.min(340 * scale, useSide ? beside : right - left)
      const maxHeight = Math.min(480 * scale, useSide ? bottom - top : above)
      const height = Math.min(panel.height, maxHeight)
      return { x: (useSide ? Math.min(right, anchor.left - gap) : right) - width, y: (useSide ? bottom : top + above) - height, width, maxHeight }
    }
  }
  const width = Math.min(panel.width, Math.max(0, viewport.width - gap * 2))
  const viewportRoom = Math.max(0, Math.min(480 * scale, viewport.height - gap * 2))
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
    width,
    maxHeight,
  }
}
