import { useSyncExternalStore } from 'react'
import { readTheme, saveTheme, subscribeTheme, themeOptions, type ThemePreference } from '../utils/theme'

export function useTheme() {
  const theme = useSyncExternalStore(subscribeTheme, readTheme, (): ThemePreference => 'system')
  return { theme, options: themeOptions, setTheme: saveTheme }
}
