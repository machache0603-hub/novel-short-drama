// 底栏始终单行：按自然控件宽度扩展编辑器，窄屏滚动不裁剪弹出菜单。
export function observeEditorToolbar(panel: HTMLElement) {
  const toolbar = panel.querySelector<HTMLElement>('[data-editor-toolbar]')
  let preferredWidth = 720
  if (!toolbar) return { get preferredWidth() { return preferredWidth }, positionMenus() {}, dispose() {} }

  function measure() {
    if (!toolbar) return
    const controls = Array.from(toolbar.children).filter((child): child is HTMLElement => child instanceof HTMLElement && getComputedStyle(child).display !== 'none')
    const barStyle = getComputedStyle(toolbar), panelStyle = getComputedStyle(panel)
    let width = Math.max(0, controls.length - 1) * (parseFloat(barStyle.columnGap) || 0)
    for (const control of controls) {
      const style = getComputedStyle(control)
      if (Number(style.flexGrow) > 0) continue
      width += control.getBoundingClientRect().width + (parseFloat(style.marginLeft) || 0) + (parseFloat(style.marginRight) || 0)
    }
    preferredWidth = Math.max(720, Math.ceil(width + parseFloat(panelStyle.paddingLeft) + parseFloat(panelStyle.paddingRight) + parseFloat(panelStyle.borderLeftWidth) + parseFloat(panelStyle.borderRightWidth) + 8))
  }

  function positionMenus() {
    if (!toolbar) return
    for (const menu of toolbar.querySelectorAll<HTMLElement>('[role="listbox"]:not([hidden]), details[open] > [role="group"]')) {
      const anchor = menu.parentElement?.getBoundingClientRect()
      if (!anchor) continue
      delete menu.dataset.editorPopover
      // 菜单有缩放入场动画，使用布局尺寸避免把过渡中的缩小宽度当作最终宽度。
      const width = Math.min(menu.offsetWidth, window.innerWidth - 24)
      menu.style.setProperty('--footer-menu-width', `${Math.ceil(width)}px`)
      menu.dataset.editorPopover = 'true'
      const above = anchor.top > window.innerHeight - anchor.bottom
      const room = Math.max(80, (above ? anchor.top : window.innerHeight - anchor.bottom) - 20)
      menu.style.setProperty('--footer-menu-room', `${room}px`)
      const left = Math.max(12, Math.min(anchor.left, window.innerWidth - menu.offsetWidth - 12))
      const top = above ? Math.max(12, anchor.top - menu.offsetHeight - 8) : anchor.bottom + 8
      menu.style.setProperty('--footer-menu-left', `${Math.round(left)}px`)
      menu.style.setProperty('--footer-menu-top', `${Math.round(top)}px`)
    }
  }

  const resize = new ResizeObserver(() => { measure(); positionMenus() })
  function observeControls() {
    resize.disconnect()
    resize.observe(toolbar!)
    for (const control of toolbar!.children) resize.observe(control)
    measure()
    positionMenus()
  }
  const mutation = new MutationObserver(observeControls)
  mutation.observe(toolbar, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'hidden', 'data-state'] })
  function scroll() {
    // 自定义下拉由 useVideoParameterSelect 收起；details 面板在这里收起。
    for (const details of toolbar!.querySelectorAll<HTMLDetailsElement>('details[open]')) details.open = false
  }
  toolbar.addEventListener('scroll', scroll, { passive: true })
  observeControls()
  return { get preferredWidth() { return preferredWidth }, positionMenus, dispose() { resize.disconnect(); mutation.disconnect(); toolbar.removeEventListener('scroll', scroll) } }
}
