import { useEffect, useSyncExternalStore } from 'react'
import type { DashboardTab } from '../pages/dashboard/logic/types'

export type AccountSettingsTab = 'text' | 'image' | 'video'

const dashboardTabs: readonly DashboardTab[] = [
  'overview', 'users', 'settings', 'account-settings', 'model-routes', 'system-monitor', 'usage-records', 'video-api', 'doubao-accounts',
]

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

function getHash() {
  return window.location.hash
}

function parseRoute(hash: string): { tab: DashboardTab; accountTab: AccountSettingsTab } {
  const [page, child] = hash.replace(/^#\/?/, '').split('?')[0].split('/')
  const target = page === 'cookie-management' || (page === 'account-settings' && child === 'doubao-pool') ? 'doubao-accounts' : page
  const tab = dashboardTabs.find(item => item === target) ?? 'overview'
  const accountTab = child === 'text' || child === 'video' ? child : 'image'
  return { tab, accountTab }
}

function navigate(tab: DashboardTab) {
  window.location.hash = '/' + tab
}

function navigateAccount(tab: AccountSettingsTab) {
  window.location.hash = '/account-settings/' + tab
}

// Keep navigation in the URL so refreshing, history navigation and signing back in
// all restore the requested admin page without introducing a separate router.
export function useAdminRoute() {
  const hash = useSyncExternalStore(subscribe, getHash)
  useEffect(() => {
    if (!/^#\/?account-settings\/doubao-pool(?:[/?]|$)/.test(hash)) return
    window.history.replaceState(window.history.state, '', '#/doubao-accounts')
    window.dispatchEvent(new Event('hashchange'))
  }, [hash])
  return { ...parseRoute(hash), navigate, navigateAccount }
}
