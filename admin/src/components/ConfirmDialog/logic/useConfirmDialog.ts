import { useCallback, type SyntheticEvent } from 'react'

// 确认弹窗用原生模态 <dialog>：处于顶层，抽屉打开时也能操作；打开后焦点落在确认按钮（保持原行为）。
export function useConfirmDialog(busy: boolean | undefined, onCancel: () => void) {
  const setDialogEl = useCallback((el: HTMLDialogElement | null) => {
    if (!el || el.open) return
    el.showModal()
    el.querySelector<HTMLButtonElement>('[data-autofocus]')?.focus()
  }, [])
  function cancel(event: SyntheticEvent<HTMLDialogElement>) {
    event.preventDefault()
    if (!busy) onCancel()
  }
  return { setDialogEl, cancel }
}
