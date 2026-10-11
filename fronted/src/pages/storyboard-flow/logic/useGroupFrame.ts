import type { FocusEvent, KeyboardEvent } from 'react'
export function useGroupFrame(id: string, name: string, onRename: (id: string, name: string) => void) {
  function onNameBlur(event: FocusEvent<HTMLInputElement>) {
    const value = event.currentTarget.value.trim()
    if (!value) event.currentTarget.value = name
    else if (value !== name) onRename(id, value)
  }
  function onNameKey(event: KeyboardEvent<HTMLInputElement>) {
    event.stopPropagation()
    if (event.key === 'Enter') event.currentTarget.blur()
    if (event.key === 'Escape') { event.currentTarget.value = name; event.currentTarget.blur() }
  }
  return { onNameKey, onNameBlur }
}
