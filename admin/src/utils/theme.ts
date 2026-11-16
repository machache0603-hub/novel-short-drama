// 后台明暗主题：跟随系统 / 浅色 / 深色。偏好保存在本机，写入 <html data-theme>，令牌见 index.css。
import { readStored, writeStored } from './storage'

export type ThemePreference = 'system' | 'light' | 'dark'

const THEME_KEY = 'admin-theme'
const THEME_EVENT = 'admin-theme-change'

export const themeOptions: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
]

export function readTheme(): ThemePreference {
  const value = readStored(THEME_KEY)
  return value === 'light' || value === 'dark' ? value : 'system'
}

export function applyTheme(value: ThemePreference) {
  const root = document.documentElement
  if (value === 'system') delete root.dataset.theme
  else root.dataset.theme = value
}

export function saveTheme(value: ThemePreference) {
  writeStored(THEME_KEY, value === 'system' ? null : value)
  applyTheme(value)
  window.dispatchEvent(new Event(THEME_EVENT))
}

export function subscribeTheme(onChange: () => void) {
  window.addEventListener(THEME_EVENT, onChange)
  window.addEventListener('storage', onChange)
  return () => {
    window.removeEventListener(THEME_EVENT, onChange)
    window.removeEventListener('storage', onChange)
  }
}
