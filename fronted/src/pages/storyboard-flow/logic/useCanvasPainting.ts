import { useCallback, useEffect, useRef } from 'react'
import type { Point } from './graph'
import { canvasGridSpacing } from './canvasViewport'

export const CANVAS_GESTURE_IDLE_MS = 500
export const CANVAS_RETAIN_LAYER_ZOOM = 0.6

// 概览保留合成层；回到阅读倍率并停稳后，才释放图层重绘清晰文字。
export function useCanvasPainting() {
  const state = useRef<{ world: HTMLDivElement | null; wrap: HTMLDivElement | null; grid: HTMLElement | null; zoom: number; timer: number }>({ world: null, wrap: null, grid: null, zoom: 0, timer: 0 })
  useEffect(() => () => {
    window.clearTimeout(state.current.timer)
    state.current.world?.removeAttribute('data-view-moving')
    state.current.world?.removeAttribute('data-view-layer')
  }, [])
  const prepareCanvas = useCallback((world: HTMLDivElement | null) => {
    const paint = state.current
    if (paint.world !== world) {
      window.clearTimeout(paint.timer)
      paint.world?.removeAttribute('data-view-moving'); paint.world?.removeAttribute('data-view-layer')
      paint.world = world
    }
    if (!world) return
    if (world.dataset.viewMoving !== 'true') world.dataset.viewMoving = 'true'
    window.clearTimeout(paint.timer)
    paint.timer = window.setTimeout(() => world.removeAttribute('data-view-moving'), CANVAS_GESTURE_IDLE_MS)
  }, [])
  const paintCanvas = useCallback((world: HTMLDivElement | null, wrap: HTMLDivElement | null, pan: Point, zoom: number, moving = true) => {
    const paint = state.current
    const width = wrap?.clientWidth ?? 0, height = wrap?.clientHeight ?? 0
    if (paint.world !== world) {
      window.clearTimeout(paint.timer)
      paint.world?.removeAttribute('data-view-moving'); paint.world?.removeAttribute('data-view-layer')
      paint.world = world
    }
    if (paint.wrap !== wrap) {
      paint.wrap = wrap
      paint.grid = wrap?.querySelector<HTMLElement>('[data-canvas-grid]') ?? null
      paint.zoom = 0
    }
    if (world) {
      const layer = zoom < CANVAS_RETAIN_LAYER_ZOOM ? 'true' : 'false'
      if (world.dataset.viewLayer !== layer) world.dataset.viewLayer = layer
    }
    const transform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`
    if (!moving) { window.clearTimeout(paint.timer); world?.removeAttribute('data-view-moving') }
    if (world && world.style.transform !== transform) {
      if (moving && world.style.transform) prepareCanvas(world)
      world.style.transform = transform
    }
    const spacing = canvasGridSpacing(zoom)
    if (wrap && paint.zoom !== zoom) {
      // 只更新实际连接点，避免继承变量让全部卡片内容重新计算样式与合成层。
      wrap.dataset.canvasZoom = String(zoom)
      const inverse = String(1 / zoom)
      wrap.querySelectorAll<HTMLElement>('[data-canvas-port]').forEach(port => port.style.setProperty('--port-inverse', inverse))
      if (paint.grid) paint.grid.style.backgroundSize = `${spacing}px ${spacing}px`
      paint.zoom = zoom
    }
    if (paint.grid) {
      const offset = 96
      paint.grid.style.transform = `translate(${(pan.x + offset) % spacing}px, ${(pan.y + offset) % spacing}px)`
    }
    return { width, height }
  }, [prepareCanvas])
  return { paintCanvas, prepareCanvas }
}
