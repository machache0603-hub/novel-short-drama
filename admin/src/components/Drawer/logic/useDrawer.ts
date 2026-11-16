import { useCallback, type SyntheticEvent } from 'react'

// 原生 <dialog> 以模态打开：焦点锁定在面板内、页面其余部分不可操作，Esc 交给 onDismiss 决定是否关闭。
export function useDrawer(busy: boolean | undefined, onDismiss: (() => void) | undefined) {
  const openModal = useCallback((el: HTMLDialogElement | null) => {
    if (el && !el.open) el.showModal()
  }, [])
  function onCancel(event: SyntheticEvent<HTMLDialogElement>) {
    event.preventDefault()
    if (!busy) onDismiss?.()
  }
  return { openModal, onCancel }
}
