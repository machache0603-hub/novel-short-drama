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
export function taskNoticePosition(anchor: NoticeBounds, panel: { width: number; height: number }, viewport: { width: number; height: number }, card?: NoticeBounds, zoom = 1, minimumWidth = 0) {
  const scale = taskNoticeScale(zoom), gap = 10 * scale, inset = 8 * scale
  const viewportRoom = Math.max(0, viewport.height - gap * 2)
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
      const compact = (useSide ? bottom - top : above) < 120 * scale
      const preferredBottom = useSide ? bottom : top + above
      const height = Math.min(panel.height, viewportRoom)
      let width = Math.min(viewport.width - gap * 2, Math.max(minimumWidth, Math.min(340 * scale, useSide ? beside : right - left)))
      const sideY = Math.max(gap, Math.min(preferredBottom - height, viewport.height - gap - height))
      if (height > preferredBottom - gap) {
        if (card.left - gap - width >= gap) return { x: card.left - gap - width, y: sideY, width, maxHeight: viewportRoom, compact }
        if (card.right + gap + width <= viewport.width - gap) return { x: card.right + gap, y: sideY, width, maxHeight: viewportRoom, compact }
      }
      // 先撑高；上方连整段文字都放不下时再加宽，下一次测量保持宽度以免反复换行。
      if (height > preferredBottom - gap) width = Math.max(width, Math.min(480 * scale, viewport.width - gap * 2))
      const x = Math.max(gap, Math.min((useSide ? Math.min(right, anchor.left - gap) : right) - width, viewport.width - gap - width))
      if (preferredBottom - height >= gap) return { x, y: preferredBottom - height, width, maxHeight: viewportRoom, compact }
      const y = Math.max(gap, Math.min(preferredBottom - height, viewport.height - gap - height))
      if (card.left - gap - width >= gap) return { x: card.left - gap - width, y, width, maxHeight: viewportRoom, compact }
      if (card.right + gap + width <= viewport.width - gap) return { x: card.right + gap, y, width, maxHeight: viewportRoom, compact }
      if (anchor.bottom + gap + height <= viewport.height - gap) return { x, y: anchor.bottom + gap, width, maxHeight: viewportRoom, compact }
      return { x, y, width, maxHeight: viewportRoom, compact }
    }
  }
  const width = Math.min(panel.width, Math.max(0, viewport.width - gap * 2))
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
    compact: false,
  }
}
