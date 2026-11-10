import { adminViewUserID } from '../../../utils/adminView'

const KEY = 'mojian-flow-last-wf'
function storageKey(userId?: number) {
  const adminId = adminViewUserID()
  return adminId ? `${KEY}:${adminId}` : userId ? `${KEY}:user:${userId}` : KEY
}

export function rememberCanvas(id: string, userId?: number) {
  try { localStorage.setItem(storageKey(userId), id); localStorage.setItem(`${storageKey(userId)}:used`, '1') } catch { /* Storage may be unavailable. */ }
}

export function rememberedCanvas(userId?: number) {
  try { return localStorage.getItem(storageKey(userId)) ?? '' } catch { return '' }
}

export function lastCanvas(workflows: { id: string }[], userId?: number) {
  let saved = '', legacy = '', used = false
  try {
    saved = localStorage.getItem(storageKey(userId)) ?? ''
    legacy = localStorage.getItem(KEY) ?? ''
    used = localStorage.getItem(`${storageKey(userId)}:used`) === '1'
  } catch { /* Existing canvases still provide a useful fallback. */ }
  const current = workflows.find(item => item.id === saved)
  if (current) return { id: current.id, used: true }
  // Migrate the old browser-wide preference only if this account owns the canvas.
  const previous = !saved && !adminViewUserID() && workflows.find(item => item.id === legacy)
  if (previous) return { id: previous.id, used: true }
  return { id: workflows[0]?.id ?? '', used: used || !!saved || workflows.length > 0 }
}
