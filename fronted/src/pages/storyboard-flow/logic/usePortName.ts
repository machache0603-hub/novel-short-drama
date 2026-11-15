import { useEffect, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { useStableEvent } from './useStableEvent'
import { taskDraftFlushIncludes } from './taskDraftEvents'

export function usePortName(name: string, onRename: (name: string) => void) {
  const [draft, setDraft] = useState('')
  const [dirty, setDirty] = useState(false)
  function change(value: string) { setDraft(value); setDirty(true) }
  function select(value: string) {
    setDirty(false)
    setDraft('')
    if (value && value !== name) onRename(value)
  }
  const commit = useStableEvent(() => {
    const value = draft.trim()
    if (dirty && value && value !== name) onRename(value)
    setDirty(false)
  })
  const beforeUnload = useStableEvent((event: BeforeUnloadEvent) => { if (dirty) event.preventDefault() })
  const flush = useStableEvent((event: Event) => { if (taskDraftFlushIncludes(event)) commit() })
  useEffect(() => {
    document.addEventListener('flowflushdrafts', flush)
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      document.removeEventListener('flowflushdrafts', flush)
      window.removeEventListener('beforeunload', beforeUnload)
    }
  }, [flush, beforeUnload])
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() }
  }
  return { value: dirty ? draft : name, change, select, commit, onKeyDown }
}
