import { nodeBounds, type NodeBox } from './graph'

export interface CanvasViewport { x: number; y: number; width: number; height: number; zoom: number }
export const INITIAL_VIEWPORT: CanvasViewport = { x: 0, y: 0, width: 1600, height: 1000, zoom: 1 }

// Keep a small screen-sized apron mounted. At overview scale it avoids repeated
// image remounts and whole-layer rasterization at every few pixels of movement.
export function bufferedViewport(view: CanvasViewport): CanvasViewport {
  const padding = 320 / view.zoom
  return { ...view, x: view.x - padding, y: view.y - padding, width: view.width + padding * 2, height: view.height + padding * 2 }
}

export function needsCanvasWindow(window: CanvasViewport, view: CanvasViewport) {
  const guard = 80 / view.zoom
  return (window.zoom <= 0.55) !== (view.zoom <= 0.55) ||
    view.zoom > window.zoom * 1.5 || view.zoom < window.zoom / 1.5 ||
    view.x - guard < window.x || view.y - guard < window.y ||
    view.x + view.width + guard > window.x + window.width ||
    view.y + view.height + guard > window.y + window.height
}

export function intersects(node: NodeBox, view: CanvasViewport, padding = 260) {
  const bounds = nodeBounds(node)
  return bounds.right >= view.x - padding && bounds.left <= view.x + view.width + padding &&
    bounds.bottom >= view.y - padding && bounds.top <= view.y + view.height + padding
}

// Per-canvas transient view, intentionally outside React state. Geometry and
// document data still use React; the minimap lens and zoom label just follow it.
export function createCanvasViewportSource(initial = INITIAL_VIEWPORT) {
  let current = initial
  const listeners = new Set<(view: CanvasViewport) => void>()
  return {
    read: () => current,
    subscribe(listener: (view: CanvasViewport) => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    publish(view: CanvasViewport) {
      if (current.x === view.x && current.y === view.y && current.width === view.width && current.height === view.height && current.zoom === view.zoom) return
      current = view
      listeners.forEach(listener => listener(view))
    },
  }
}
export type CanvasViewportSource = ReturnType<typeof createCanvasViewportSource>
