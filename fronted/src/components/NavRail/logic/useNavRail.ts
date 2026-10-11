import { useState } from 'react'

const HIDDEN_KEY = 'mojian-navigation-hidden'

function initialHidden(): boolean {
  try { return localStorage.getItem(HIDDEN_KEY) === 'true' } catch { return false }
}

const STORAGE_KEY = 'mojian-navigation-collapsed'

function initialCollapsed(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

export function useNavRail(inviteCode?: string) {
  const [hidden, setHidden] = useState(initialHidden)
  function toggleHidden() {
    const next = !hidden
    setHidden(next)
    try { localStorage.setItem(HIDDEN_KEY, String(next)) } catch { /* Navigation remains available without storage. */ }
  }
  const [inviteMessage, setInviteMessage] = useState('')
  async function copyInvite() {
    if (!inviteCode) return
    try { await navigator.clipboard.writeText(inviteCode); setInviteMessage('邀请码已复制') }
    catch { setInviteMessage(`邀请码：${inviteCode}`) }
  }
  const [collapsed] = useState(initialCollapsed)

  return { hidden, toggleHidden, collapsed, copyInvite, inviteMessage }
}
