import { useCallback, useLayoutEffect, useRef } from 'react'
import type { AgentScreenRect } from './types'

const GAP = 12
const OFFSET = '--agent-launcher-offset'
const OBSCURED = 'data-launcher-obscured'

function freePosition(anchor: { x: number; y: number }, width: number, height: number, panels: AgentScreenRect[]) {
  const candidates = (start: number, values: number[]) => [start, ...values.filter(value => value >= GAP && value < start).sort((a, b) => b - a)]
  const columns = candidates(anchor.x, panels.map(panel => panel.left - width - GAP))
  const rows = candidates(anchor.y, panels.map(panel => panel.top - height - GAP))
  // 优先留在底部，沿同一行向左找空位；窄屏没有侧边空位时再沿面板上缘找。
  for (const y of rows) for (const x of columns) {
    if (panels.every(panel => x + width <= panel.left || x >= panel.right || y + height <= panel.top || y >= panel.bottom)) return { x, y }
  }
  return null
}

export function useAgentLauncher(panelKey: string | undefined, hidden: boolean) {
  const launcher = useRef<HTMLButtonElement | null>(null)
  const setLauncherEl = useCallback((element: HTMLButtonElement | null) => { launcher.current = element }, [])

  useLayoutEffect(() => {
    const button = launcher.current
    if (!button || hidden || !panelKey) return
    const obstacles = [...document.querySelectorAll<HTMLElement>('[data-agent-launcher-avoid]')]
    if (!obstacles.length) return
    let frame = 0

    function reposition() {
      frame = 0
      if (!button) return
      const width = button.offsetWidth, height = button.offsetHeight
      if (!width || !height) return
      const { right, bottom } = getComputedStyle(button)
      const viewport = document.documentElement
      const anchor = { x: viewport.clientWidth - width - parseFloat(right), y: viewport.clientHeight - height - parseFloat(bottom) }
      const panels = obstacles.flatMap(element => {
        if (!element.isConnected || getComputedStyle(element).visibility !== 'visible') return []
        const box = element.getBoundingClientRect()
        return box.width && box.height ? [box] : []
      })
      const place = freePosition(anchor, width, height, panels)
      const offset = place && (place.x !== anchor.x || place.y !== anchor.y) ? `${place.x - anchor.x}px ${place.y - anchor.y}px` : ''
      if (button.style.getPropertyValue(OFFSET) !== offset) button.style.setProperty(OFFSET, offset)
      button.toggleAttribute(OBSCURED, !place)
    }

    function schedule() { if (!frame) frame = requestAnimationFrame(reposition) }

    const sizes = new ResizeObserver(schedule)
    const positions = new MutationObserver(records => {
      if (records.some(record => record.attributeName && record.oldValue !== (record.target as Element).getAttribute(record.attributeName))) schedule()
    })
    sizes.observe(button)
    for (const element of obstacles) {
      sizes.observe(element)
      positions.observe(element, { attributes: true, attributeOldValue: true, attributeFilter: ['style', 'data-expanded'] })
    }
    window.addEventListener('resize', schedule)
    reposition()
    return () => {
      cancelAnimationFrame(frame)
      sizes.disconnect()
      positions.disconnect()
      window.removeEventListener('resize', schedule)
      button.style.removeProperty(OFFSET)
      button.removeAttribute(OBSCURED)
    }
  }, [panelKey, hidden])

  return setLauncherEl
}
