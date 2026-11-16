// 助手面板的尺寸与位置：浮动时为 16:9 / 21:9 横向窗口，可拖动、可按比例缩放；停靠时覆盖在画布右侧，只调宽度。
// 这里只放纯计算，读写偏好和指针事件在 useAgentSession 里。

export type PanelRatio = '16:9' | '21:9'
export const PANEL_RATIOS: readonly PanelRatio[] = ['16:9', '21:9']
export interface FloatPlace { x: number; y: number; width: number }
export interface Viewport { width: number; height: number }

/** 浮动窗口与视口边缘保持的最小距离 */
export const FLOAT_EDGE = 12
/** 浮动窗口最小高度：保证对话区在输入区之外还有可读空间 */
export const FLOAT_MIN_HEIGHT = 360
export const DEFAULT_FLOAT_HEIGHT = 495

export function ratioValue(ratio: PanelRatio) { return ratio === '21:9' ? 21 / 9 : 16 / 9 }
export function parseRatio(value: string | null): PanelRatio { return value === '21:9' ? '21:9' : '16:9' }
export function floatHeight(width: number, ratio: PanelRatio) { return Math.round(width / ratioValue(ratio)) }
export function defaultFloatWidth(ratio: PanelRatio) { return Math.round(DEFAULT_FLOAT_HEIGHT * ratioValue(ratio)) }

/** 按比例限制宽度：不超出视口（含高度方向），也不小于最小高度对应的宽度；视口太小时以视口为准。 */
export function clampFloatWidth(width: number, ratio: PanelRatio, viewport: Viewport) {
  const r = ratioValue(ratio)
  const max = Math.max(0, Math.min(viewport.width - 2 * FLOAT_EDGE, (viewport.height - 2 * FLOAT_EDGE) * r))
  const min = Math.min(FLOAT_MIN_HEIGHT * r, max)
  return Math.round(Math.max(min, Math.min(max, width)))
}

/** 拖动后的位置：窗口整体留在视口内。 */
export function clampFloatPosition(x: number, y: number, size: { width: number; height: number }, viewport: Viewport) {
  return {
    x: Math.round(Math.max(FLOAT_EDGE, Math.min(viewport.width - size.width - FLOAT_EDGE, x))),
    y: Math.round(Math.max(FLOAT_EDGE, Math.min(viewport.height - size.height - FLOAT_EDGE, y))),
  }
}

/** 切换比例时保持高度不变，只改变宽度，再按新比例限制。 */
export function switchRatioWidth(width: number, from: PanelRatio, to: PanelRatio, viewport: Viewport) {
  return clampFloatWidth(floatHeight(width, from) * ratioValue(to), to, viewport)
}

export function parseFloatPlace(value: string | null): FloatPlace | null {
  try {
    const place = JSON.parse(value ?? 'null') as Partial<FloatPlace> | null
    if (!place || ![place.x, place.y, place.width].every(item => typeof item === 'number' && Number.isFinite(item))) return null
    return { x: Math.round(place.x!), y: Math.round(place.y!), width: Math.round(place.width!) }
  } catch { return null }
}

export const DOCK_MIN = 360, DOCK_MAX = 560, DOCK_DEFAULT = 420
export function clampDock(value: number) { return Math.round(Math.max(DOCK_MIN, Math.min(DOCK_MAX, value))) }
export function parseDockWidth(value: string | null) { const saved = Number(value); return value && Number.isFinite(saved) && saved > 0 ? clampDock(saved) : DOCK_DEFAULT }

/** 右下角缩放：左上角尽量不动；贴近视口右侧或底部放不下时整体向左上移动。 */
export function resizeFloat(rect: { left: number; top: number; width: number }, delta: number, ratio: PanelRatio, viewport: Viewport): FloatPlace {
  const width = clampFloatWidth(rect.width + delta, ratio, viewport)
  return { ...clampFloatPosition(rect.left, rect.top, { width, height: floatHeight(width, ratio) }, viewport), width }
}

/** 缩放把手的拖动量：横向和纵向（按比例换算成宽度）取变化更大的一边。 */
export function resizeDelta(dx: number, dy: number, ratio: PanelRatio) {
  const fromHeight = dy * ratioValue(ratio)
  return Math.abs(dx) >= Math.abs(fromHeight) ? dx : fromHeight
}
