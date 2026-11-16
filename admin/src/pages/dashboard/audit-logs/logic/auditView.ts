import { auditCategories } from '../../../../api/auditLogs'

export function categoryLabel(value: string) {
  return auditCategories.find(item => item.value === value)?.label ?? value
}

export function auditTime(value: string) {
  const time = new Date(value)
  return Number.isNaN(time.getTime()) ? value : time.toLocaleString('zh-CN', { hour12: false })
}

// 变更前后快照按 JSON 缩进显示；后端负责去除敏感字段。
export function snapshotText(value: unknown) {
  if (value === undefined || value === null) return '—'
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}
