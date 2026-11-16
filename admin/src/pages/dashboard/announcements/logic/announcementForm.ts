// 公告表单：草稿 ↔ 接口输入转换与校验（纯函数）。
import type { Announcement, AnnouncementInput, AnnouncementLevel, AnnouncementPlacement, AnnouncementStatus } from '../../../../api/announcements'

export interface AnnouncementDraft {
  title: string
  body: string
  level: AnnouncementLevel
  placements: AnnouncementPlacement[]
  audience: 'all' | 'users'
  userIds: string
  startsAt: string
  endsAt: string
  dismissible: boolean
}

export const levelOptions: { value: AnnouncementLevel; label: string }[] = [
  { value: 'info', label: '通知' },
  { value: 'warning', label: '提醒' },
  { value: 'critical', label: '重要' },
]

export const placementOptions: { value: AnnouncementPlacement; label: string; hint: string }[] = [
  { value: 'banner', label: '顶部横幅', hint: '用户端页面顶部一行提示，可关闭' },
  { value: 'popup', label: '登录后弹窗', hint: '登录后弹出一次，确认后不再显示' },
  { value: 'inbox', label: '通知中心', hint: '进入通知列表，带未读标记' },
]

export const statusOptions: { value: '' | AnnouncementStatus; label: string }[] = [
  { value: '', label: '全部' },
  { value: 'draft', label: '草稿' },
  { value: 'scheduled', label: '待生效' },
  { value: 'active', label: '生效中' },
  { value: 'ended', label: '已结束' },
  { value: 'offline', label: '已下线' },
]

export const emptyDraft: AnnouncementDraft = {
  title: '', body: '', level: 'info', placements: ['banner'], audience: 'all', userIds: '', startsAt: '', endsAt: '', dismissible: true,
}

const pad = (n: number) => String(n).padStart(2, '0')
function toLocalInput(value?: string) {
  if (!value) return ''
  const time = new Date(value)
  if (Number.isNaN(time.getTime())) return ''
  return `${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())}T${pad(time.getHours())}:${pad(time.getMinutes())}`
}

export function draftFrom(item: Announcement): AnnouncementDraft {
  return {
    title: item.title, body: item.body, level: item.level, placements: [...item.placements], audience: item.audience,
    userIds: item.userIds.join(', '), startsAt: toLocalInput(item.startsAt), endsAt: toLocalInput(item.endsAt), dismissible: item.dismissible,
  }
}

export function parseUserIds(text: string): number[] | null {
  const parts = text.split(/[\s,，、]+/).filter(Boolean)
  if (parts.some(part => !/^\d+$/.test(part))) return null
  return [...new Set(parts.map(Number).filter(id => id > 0))]
}

export function draftIssue(draft: AnnouncementDraft): string {
  if (!draft.title.trim()) return '请填写公告标题。'
  if (draft.title.trim().length > 80) return '公告标题最多 80 个字。'
  if (!draft.body.trim()) return '请填写公告正文。'
  if (draft.body.length > 2000) return '公告正文最多 2000 个字。'
  if (!draft.placements.length) return '请至少选择一种投放位置。'
  if (draft.audience === 'users') {
    const ids = parseUserIds(draft.userIds)
    if (!ids) return '用户 ID 只能填写数字，用逗号或空格分隔。'
    if (!ids.length) return '定向投放需要至少填写一个用户 ID。'
    if (ids.length > 500) return '一次最多定向 500 位用户。'
  }
  if (draft.startsAt && draft.endsAt && draft.endsAt <= draft.startsAt) return '结束时间必须晚于开始时间。'
  return ''
}

export function draftInput(draft: AnnouncementDraft): AnnouncementInput {
  return {
    title: draft.title.trim(),
    body: draft.body.trim(),
    level: draft.level,
    placements: draft.placements,
    audience: draft.audience,
    userIds: draft.audience === 'users' ? parseUserIds(draft.userIds) ?? [] : [],
    startsAt: draft.startsAt ? new Date(draft.startsAt).toISOString() : '',
    endsAt: draft.endsAt ? new Date(draft.endsAt).toISOString() : '',
    dismissible: draft.dismissible,
  }
}

export function statusLabel(status: AnnouncementStatus) {
  return statusOptions.find(option => option.value === status)?.label ?? status
}

export function placementLabel(value: AnnouncementPlacement) {
  return placementOptions.find(option => option.value === value)?.label ?? value
}

export function levelLabel(value: AnnouncementLevel) {
  return levelOptions.find(option => option.value === value)?.label ?? value
}

export function windowLabel(item: Announcement) {
  const format = (value?: string) => value ? new Date(value).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''
  if (!item.startsAt && !item.endsAt) return '发布后立即生效 · 长期'
  return `${format(item.startsAt) || '立即'} 至 ${format(item.endsAt) || '长期'}`
}
