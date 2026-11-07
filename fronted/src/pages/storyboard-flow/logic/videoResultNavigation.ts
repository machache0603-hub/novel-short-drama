import type { KeyboardEvent, SyntheticEvent } from 'react'

export interface VideoResultNavigation {
  nodeId: string
  index: number
  count: number
  loading: boolean
  disabled: boolean
  error: string
  previous: () => void
  next: () => void
  retry: () => void
  onKeyDown: (event: KeyboardEvent) => void
}

export function stopResultNavigationEvent(event: SyntheticEvent) { event.stopPropagation() }
