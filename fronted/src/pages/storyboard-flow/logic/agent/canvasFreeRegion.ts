// 助手面板覆盖在画布上层时，“在画布上定位”要把任务放进没被面板遮住的区域。
// 返回相对画布左上角的矩形：面板不重叠时为整个画布；重叠时取左、右、上、下四块空白中面积最大且放得下任务的一块。
export interface ScreenRect { left: number; top: number; right: number; bottom: number }
export interface CanvasRegion { x: number; y: number; width: number; height: number }

export function freeCanvasRegion(wrap: ScreenRect, avoid?: ScreenRect | null, min = { width: 320, height: 240 }): CanvasRegion {
  const full = { x: 0, y: 0, width: wrap.right - wrap.left, height: wrap.bottom - wrap.top }
  if (!avoid) return full
  const left = Math.max(wrap.left, avoid.left), right = Math.min(wrap.right, avoid.right)
  const top = Math.max(wrap.top, avoid.top), bottom = Math.min(wrap.bottom, avoid.bottom)
  if (right <= left || bottom <= top) return full
  const candidates = [
    { x: 0, y: 0, width: left - wrap.left, height: full.height },
    { x: right - wrap.left, y: 0, width: wrap.right - right, height: full.height },
    { x: 0, y: 0, width: full.width, height: top - wrap.top },
    { x: 0, y: bottom - wrap.top, width: full.width, height: wrap.bottom - bottom },
  ].filter(region => region.width >= min.width && region.height >= min.height)
  // 面板几乎盖住整个画布（如手机全屏）时退回整个画布。
  if (!candidates.length) return full
  return candidates.reduce((best, region) => region.width * region.height > best.width * best.height ? region : best)
}
