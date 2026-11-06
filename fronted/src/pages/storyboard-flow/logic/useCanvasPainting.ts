import { useCallback, useEffect, useRef } from 'react'
import type { Point } from './graph'
import { canvasGridSpacing } from './canvasViewport'

// Composite while the camera is moving, then release the bitmap layer so that
// the browser rerasterizes text and original images at the final zoom level.
export function useCanvasPainting() {
  const state = useRef<{ world: HTMLDivElement | null; wrap: HTMLDivElement | null; grid: HTMLElement | null; zoom: number; timer: number }>({ world: null, wrap: null, grid: null, zoom: 0, timer: 0 })
  useEffect(() => () => {
    window.clearTimeout(state.current.timer)
    state.current.world?.removeAttribute('data-view-moving')
  }, [])
  const prepareCanvas = useCallback((world: HTMLDivElement | null) => {
    const paint = state.current
    if (paint.world !== world) {
      window.clearTimeout(paint.timer)
      paint.world?.removeAttribute('data-view-moving')
      paint.world = world
    }
    if (!world) return
    if (world.dataset.viewMoving !== 'true') world.dataset.viewMoving = 'true'
    window.clearTimeout(paint.timer)
    paint.timer = window.setTimeout(() => world.removeAttribute('data-view-moving'), 180)
  }, [])
  const paintCanvas = useCallback((world: HTMLDivElement | null, wrap: HTMLDivElement | null, pan: Point, zoom: number, moving = true) => {
    const paint = state.current
    // Complete layout reads before any writes.
    const width = wrap?.clientWidth ?? 0, height = wrap?.clientHeight ?? 0
    if (paint.world !== world) {
      window.clearTimeout(paint.timer)
      paint.world?.removeAttribute('data-view-moving')
      paint.world = world
    }
    if (paint.wrap !== wrap) {
      paint.wrap = wrap
      paint.grid = wrap?.querySelector<HTMLElement>('[data-canvas-grid]') ?? null
      paint.zoom = 0
    }
    const transform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`
    if (!moving) {
      window.clearTimeout(paint.timer)
      world?.removeAttribute('data-view-moving')
    }
    if (world && world.style.transform !== transform) {
      if (moving && world.style.transform) {
        prepareCanvas(world)
      }
      world.style.transform = transform
    }
    const spacing = canvasGridSpacing(zoom)
    if (wrap && paint.zoom !== zoom) {
      wrap.style.setProperty('--port-inverse', String(1 / zoom))
      if (paint.grid) paint.grid.style.backgroundSize = `${spacing}px ${spacing}px`
      paint.zoom = zoom
    }
    if (paint.grid) {
      // Offset the oversized grid by whole cells, keeping its surface bounded.
      const offset = 96
      paint.grid.style.transform = `translate(${(pan.x + offset) % spacing}px, ${(pan.y + offset) % spacing}px)`
    }
    return { width, height }
  }, [prepareCanvas])
  return { paintCanvas, prepareCanvas }
}
