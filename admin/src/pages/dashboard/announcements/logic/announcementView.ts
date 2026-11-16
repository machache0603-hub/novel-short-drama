import type { AnnouncementLevel, AnnouncementStatus } from '../../../../api/announcements'
import type { PillTone } from '../../../../components/StatusPill'

export function levelTone(level: AnnouncementLevel): PillTone {
  return level === 'critical' ? 'danger' : level === 'warning' ? 'warning' : 'accent'
}

export function statusTone(status: AnnouncementStatus): PillTone {
  return status === 'active' ? 'success' : status === 'scheduled' ? 'accent' : status === 'offline' ? 'warning' : 'neutral'
}
