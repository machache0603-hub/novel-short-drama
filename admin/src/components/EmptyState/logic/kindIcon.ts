import type { IconKey } from '../../Icon/logic/paths'

const icons: Record<string, IconKey> = { search: 'search', error: 'alert', plug: 'plug', lock: 'lock' }

export function kindIcon(kind: string): IconKey {
  return icons[kind] ?? 'inbox'
}
