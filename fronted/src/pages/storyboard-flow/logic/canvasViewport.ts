import { nodeBounds, type NodeBox, type Point, type Size } from './graph'

export const MIN_CANVAS_ZOOM = 0.1
export const MAX_CANVAS_ZOOM = 8
export interface SavedCanvasViewport { version: 1; center: Point; zoom: number }
export interface CanvasTransform { pan: Point; zoom: number }

// 整理只定位阅读起点，避免为了容纳整张大画布而降到最小倍率。
export function arrangedCanvasViewport(nodes: NodeBox[], size: Size, currentZoom: number, anchor?: NodeBox): CanvasTransform {
  const zoom = Math.max(0.6, Math.min(MAX_CANVAS_ZOOM, Number.isFinite(currentZoom) ? currentZoom : 1))
  const first = anchor ?? nodes.reduce<NodeBox | undefined>((best, node) => !best || node.x < best.x || node.x === best.x && node.y < best.y ? node : best, undefined)
  if (!first) return restoreViewport({ version: 1, center: { x: 0, y: 0 }, zoom }, size)
  const box = nodeBounds(first)
  const top = size.width <= 900 ? 184 : 130
  return { zoom, pan: { x: 80 - box.left * zoom, y: top - box.top * zoom } }
}

// 缩小时逐级稀疏点阵，避免像素级密集网格的摩尔纹和闪烁。
export function canvasGridSpacing(zoom: number): number {
  let spacing = 12 * Math.max(MIN_CANVAS_ZOOM, zoom)
  while (spacing < 10) spacing *= 2
  return spacing
}
// v2 重新计算默认视角：任务从工具栏下方开始排列，避免画布上方大片空白。
const STORAGE_PREFIX = 'mojian-flow-viewport-v2:'

export function viewportStorageKey(workflowId: string) { return STORAGE_PREFIX + encodeURIComponent(workflowId) }

// 保存世界坐标中心，不保存像素偏移；不同窗口大小仍回到同一工作区域。
export function snapshotViewport(pan: Point, zoom: number, size: Size): SavedCanvasViewport {
  return { version: 1, center: { x: (size.width / 2 - pan.x) / zoom, y: (size.height / 2 - pan.y) / zoom }, zoom }
}

export function restoreViewport(saved: SavedCanvasViewport, size: Size): CanvasTransform {
  return { pan: { x: size.width / 2 - saved.center.x * saved.zoom, y: size.height / 2 - saved.center.y * saved.zoom }, zoom: saved.zoom }
}

export function parseViewport(value: string | null): SavedCanvasViewport | null {
  try {
    const saved = JSON.parse(value ?? 'null')
    if (saved?.version !== 1 || !Number.isFinite(saved.center?.x) || !Number.isFinite(saved.center?.y) ||
      !Number.isFinite(saved.zoom) || saved.zoom < MIN_CANVAS_ZOOM || saved.zoom > MAX_CANVAS_ZOOM) return null
    return { version: 1, center: { x: saved.center.x, y: saved.center.y }, zoom: saved.zoom }
  } catch { return null }
}

export function readViewport(workflowId: string): SavedCanvasViewport | null {
  try { return parseViewport(localStorage.getItem(viewportStorageKey(workflowId))) } catch { return null }
}

export function writeViewport(workflowId: string, saved: SavedCanvasViewport) {
  if (!workflowId) return
  try { localStorage.setItem(viewportStorageKey(workflowId), JSON.stringify(saved)) } catch { /* 禁用存储不影响画布操作。 */ }
}

// 按所有任务的完整边界适配；任务顶部固定留出工具栏空间，避免垂直居中
// 造成上方大片空白。空画布仍以世界原点为中心。
export function fitCanvasViewport(nodes: NodeBox[], size: Size): CanvasTransform {
  const boxes = nodes.filter((node) => Number.isFinite(node.x) && Number.isFinite(node.y)).map(nodeBounds)
  if (!boxes.length) return restoreViewport({ version: 1, center: { x: 0, y: 0 }, zoom: 1 }, size)
  const bounds = boxes.reduce((all, box) => ({ left: Math.min(all.left, box.left), right: Math.max(all.right, box.right), top: Math.min(all.top, box.top), bottom: Math.max(all.bottom, box.bottom) }))
  const zoom = Math.max(MIN_CANVAS_ZOOM, Math.min(1, Math.max(1, size.width - 120) / Math.max(1, bounds.right - bounds.left), Math.max(1, size.height - 120) / Math.max(1, bounds.bottom - bounds.top)))
  const topGap = 76
  const centerY = bounds.top + Math.max(0, size.height / 2 - topGap) / zoom
  return restoreViewport({ version: 1, center: { x: (bounds.left + bounds.right) / 2, y: centerY }, zoom }, size)
}
