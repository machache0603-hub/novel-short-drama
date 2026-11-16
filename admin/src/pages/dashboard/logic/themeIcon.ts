import type { IconKey } from '../../../components/Icon/logic/paths'
import type { ThemePreference } from '../../../utils/theme'

export function themeIcon(value: ThemePreference): IconKey {
  return value === 'light' ? 'sun' : value === 'dark' ? 'moon' : 'system'
}
