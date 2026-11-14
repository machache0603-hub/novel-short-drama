import { useCallback, useLayoutEffect, useRef } from 'react'

// 只挂载当前选中块的工具栏。原生popover脱离画布缩放和裁剪，仍保留主题继承。
export function useVideoNodeActions() {
  const toolbar = useRef<HTMLDivElement | null>(null)
  const setToolbarEl = useCallback((el: HTMLDivElement | null) => { toolbar.current = el }, [])
  useLayoutEffect(() => {
    const bar = toolbar.current
    const card = bar?.closest<HTMLElement>('[data-node-id]')
    const canvas = card?.closest<HTMLElement>('[data-canvas-connecting]')
    if (!bar || !card || !canvas) return
    let frame = 0, previous = ''
    function position() {
      frame = 0
      if (!bar || !card || !canvas) return
      const target = card.getBoundingClientRect(), area = canvas.getBoundingClientRect()
      const visible = target.bottom > area.top && target.top < area.bottom && target.right > area.left && target.left < area.right
      if (!visible || document.fullscreenElement) {
        if (bar.matches(':popover-open')) bar.hidePopover()
        return
      }
      if (!bar.matches(':popover-open')) { bar.style.visibility = 'hidden'; bar.showPopover() }
      const width = bar.offsetWidth, height = bar.offsetHeight
      const left = Math.max(12, Math.min(window.innerWidth - width - 12, target.left + target.width / 2 - width / 2))
      const above = target.top - height - 32
      const minimum = Math.max(72, area.top + 8)
      const top = Math.max(12, Math.min(window.innerHeight - height - 12, above >= minimum ? above : Math.max(minimum, target.bottom + 14)))
      const value = `${left},${top}`
      if (value !== previous) { bar.style.left = `${left}px`; bar.style.top = `${top}px`; previous = value }
      bar.style.visibility = 'visible'
    }
    function schedule() { if (!frame) frame = requestAnimationFrame(position) }
    const resize = new ResizeObserver(schedule)
    resize.observe(bar); resize.observe(card); resize.observe(canvas)
    const mutations = new MutationObserver(schedule)
    // 仅观察这个节点及画布祖先的样式，避免其他几百个节点触发布局测量。
    for (let el: HTMLElement | null = card; el; el = el === canvas ? null : el.parentElement) {
      mutations.observe(el, { attributes: true, attributeFilter: ['style'] })
    }
    window.addEventListener('resize', schedule)
    document.addEventListener('scroll', schedule, true)
    document.addEventListener('fullscreenchange', schedule)
    position()
    return () => {
      cancelAnimationFrame(frame); resize.disconnect(); mutations.disconnect()
      window.removeEventListener('resize', schedule)
      document.removeEventListener('scroll', schedule, true)
      document.removeEventListener('fullscreenchange', schedule)
      if (bar.matches(':popover-open')) bar.hidePopover()
    }
  }, [])
  return { setToolbarEl }
}
