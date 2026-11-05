import type { SyntheticEvent } from 'react'

export function useApiAccessDialog(busy: boolean, onClose: () => void) {
  function setDialogElement(element: HTMLDialogElement | null) {
    if (element && !element.open) element.showModal()
  }
  function cancel(event: SyntheticEvent<HTMLDialogElement>) {
    event.preventDefault()
    if (!busy) onClose()
  }
  return { setDialogElement, cancel }
}
