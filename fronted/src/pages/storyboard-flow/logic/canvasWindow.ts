import { nodeBounds, type NodeBox } from './graph'

export interface CanvasViewport { x: number; y: number; width: number; height: number; zoom: number }
export const INITIAL_VIEWPORT: CanvasViewport = { x: 0, y: 0, width: 1600, height: 1000, zoom: 1 }
export const CANVAS_COMPACT_ENTER = 0.5
export const CANVAS_COMPACT_EXIT = 0.6
export const CANVAS_WINDOW_IDLE_MS = 1500
export const CANVAS_OVERVIEW_ENTER = 0.35
export const CANVAS_OVERVIEW_EXIT = 0.42
export const CANVAS_RASTER_ENTER = 0.14
export const CANVAS_RASTER_EXIT = 0.18

export function rasterAtZoom(current: boolean, zoom: number) {
  return current ? zoom < CANVAS_RASTER_EXIT : zoom <= CANVAS_RASTER_ENTER
}

export function overviewAtZoom(current: boolean, zoom: number) {
  return current ? zoom < CANVAS_OVERVIEW_EXIT : zoom <= CANVAS_OVERVIEW_ENTER
}

export function compactAtZoom(current: boolean, zoom: number) {
  return current ? zoom < CANVAS_COMPACT_EXIT : zoom <= CANVAS_COMPACT_ENTER
}

// 缩放手势期间只扩大挂载窗口，空闲后再统一收缩。
export function unionCanvasWindow(previous: CanvasViewport, next: CanvasViewport): CanvasViewport {
  const x = Math.min(previous.x, next.x), y = Math.min(previous.y, next.y)
  return { x, y, width: Math.max(previous.x + previous.width, next.x + next.width) - x,
    height: Math.max(previous.y + previous.height, next.y + next.height) - y, zoom: next.zoom }
}

// Keep a small screen-sized apron mounted. At overview scale it avoids repeated
// image remounts and whole-layer rasterization at every few pixels of movement.
export function bufferedViewport(view: CanvasViewport): CanvasViewport {
  const padding = 320 / view.zoom
  return { ...view, x: view.x - padding, y: view.y - padding, width: view.width + padding * 2, height: view.height + padding * 2 }
}

export function needsCanvasWindow(window: CanvasViewport, view: CanvasViewport) {
  const guard = 80 / view.zoom
  return view.x - guard < window.x || view.y - guard < window.y ||
    view.x + view.width + guard > window.x + window.width ||
    view.y + view.height + guard > window.y + window.height
}

export function intersects(node: NodeBox, view: CanvasViewport, padding = 260) {
  const bounds = nodeBounds(node)
  return bounds.right >= view.x - padding && bounds.left <= view.x + view.width + padding &&
    bounds.bottom >= view.y - padding && bounds.top <= view.y + view.height + padding
}
