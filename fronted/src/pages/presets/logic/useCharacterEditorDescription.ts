import { useCallback, useRef, useState } from 'react'

export function useCharacterEditorDescription(initialValue: string, onCommit: (value: string) => void) {
  const [value, setValue] = useState(initialValue)
  const [expanded, setExpanded] = useState(false)
  const skipNextSaveRef = useRef(false)

  const updateValue = useCallback((nextValue: string) => {
    setValue(nextValue)
  }, [])

  const save = useCallback(() => {
    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false
      return
    }
    onCommit(value)
  }, [onCommit, value])

  const prepareExpanded = useCallback(() => {
    skipNextSaveRef.current = true
  }, [])

  const openExpanded = useCallback(() => {
    skipNextSaveRef.current = false
    setExpanded(true)
  }, [])

  const closeExpanded = useCallback(() => {
    onCommit(value)
    setExpanded(false)
  }, [onCommit, value])

  return {
    value,
    length: Array.from(value).length,
    expanded,
    updateValue,
    save,
    prepareExpanded,
    openExpanded,
    closeExpanded,
  }
}
