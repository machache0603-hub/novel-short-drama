// 助手面板的尺寸与位置：浮动时可拖动，四边四角自由调整宽高；停靠时覆盖在画布右侧，只调宽度。
// 这里只放纯计算，读写偏好和指针/键盘事件在 useAgentSession 里。

export type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
/** 只响应指针的边与角；右下角是可聚焦的缩放把手，单独渲染 */
export const FLOAT_EDGES: readonly ResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'sw']
export interface FloatPlace { x: number; y: number; width: number; height: number }
export interface Viewport { width: number; height: number }
export interface PanelRect { left: number; top: number; width: number; height: number }

/** 浮动窗口与视口边缘保持的最小距离 */
export const FLOAT_EDGE = 12
/** 默认大小（横向）；样式表中的 --agent-w / --agent-h 默认值与此一致 */
export const DEFAULT_FLOAT = { width: 880, height: 495 }
/** 最小大小：窄于 600px 时自动切换为单栏，高度保证输入区之外还有可读的对话区 */
export const FLOAT_MIN = { width: 380, height: 360 }
/** 键盘调整的步长；按住 Shift 用大步长 */
export const KEY_STEP = 16, KEY_STEP_LARGE = 64

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

/** 拖动后的位置：窗口整体留在视口内。 */
export function clampFloatPosition(x: number, y: number, size: { width: number; height: number }, viewport: Viewport) {
  return {
    x: Math.round(clamp(x, FLOAT_EDGE, viewport.width - size.width - FLOAT_EDGE)),
    y: Math.round(clamp(y, FLOAT_EDGE, viewport.height - size.height - FLOAT_EDGE)),
  }
}

/** 拖某条边或某个角：只移动被拖的边，对边不动；不小于最小尺寸，也不越出视口。 */
export function resizeFloat(rect: PanelRect, edge: ResizeEdge, dx: number, dy: number, viewport: Viewport): FloatPlace {
  let left = rect.left, top = rect.top, right = rect.left + rect.width, bottom = rect.top + rect.height
  if (edge.includes('e')) right = clamp(right + dx, left + FLOAT_MIN.width, viewport.width - FLOAT_EDGE)
  if (edge.includes('w')) left = clamp(left + dx, FLOAT_EDGE, right - FLOAT_MIN.width)
  if (edge.includes('s')) bottom = clamp(bottom + dy, top + FLOAT_MIN.height, viewport.height - FLOAT_EDGE)
  if (edge.includes('n')) top = clamp(top + dy, FLOAT_EDGE, bottom - FLOAT_MIN.height)
  return { x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) }
}

/** 方向键对应的位移；不是方向键时返回 null。 */
export function arrowDelta(key: string, large: boolean) {
  const step = large ? KEY_STEP_LARGE : KEY_STEP
  const direction = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[key]
  return direction ? { dx: direction[0] * step, dy: direction[1] * step } : null
}

export function parseFloatPlace(value: string | null): FloatPlace | null {
  try {
    const place = JSON.parse(value ?? 'null') as Partial<FloatPlace> | null
    if (!place || ![place.x, place.y, place.width, place.height].every(item => typeof item === 'number' && Number.isFinite(item))) return null
    return { x: Math.round(place.x!), y: Math.round(place.y!), width: Math.max(FLOAT_MIN.width, Math.round(place.width!)), height: Math.max(FLOAT_MIN.height, Math.round(place.height!)) }
  } catch { return null }
}

export const DOCK_MIN = 360, DOCK_MAX = 560, DOCK_DEFAULT = 420
export function clampDock(value: number) { return Math.round(clamp(value, DOCK_MIN, DOCK_MAX)) }
export function parseDockWidth(value: string | null) { const saved = Number(value); return value && Number.isFinite(saved) && saved > 0 ? clampDock(saved) : DOCK_DEFAULT }

/** 浮动窗口左侧对话列表：可隐藏，拖分隔条调宽；对话区至少保留 SIDEBAR_MAIN_MIN */
export const SIDEBAR_MIN = 160, SIDEBAR_MAX = 360, SIDEBAR_DEFAULT = 212, SIDEBAR_MAIN_MIN = 420
export function clampSidebar(width: number, panelWidth: number) {
  return Math.round(clamp(width, SIDEBAR_MIN, Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, panelWidth - SIDEBAR_MAIN_MIN))))
}
export function parseSidebarWidth(value: string | null) { const saved = Number(value); return value && Number.isFinite(saved) && saved > 0 ? Math.round(clamp(saved, SIDEBAR_MIN, SIDEBAR_MAX)) : SIDEBAR_DEFAULT }
