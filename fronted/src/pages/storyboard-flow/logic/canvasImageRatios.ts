import type { Size } from './graph'

export const IMAGE_RATIO_TOLERANCE = 0.005

// 预览档位会改变像素数，卡片几何只依赖比例。保留第一次有效加载的身份。
export function mergeImageRatios(previous: ReadonlyMap<string, Size>, reported: ReadonlyMap<string, Size>) {
  let next: Map<string, Size> | undefined
  for (const [assetId, { width, height }] of reported) {
    if (!assetId || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) continue
    const ratio = width / height, before = previous.get(assetId)
    if (before && Math.abs(ratio / (before.width / before.height) - 1) < IMAGE_RATIO_TOLERANCE) continue
    next ??= new Map(previous)
    next.set(assetId, { width: ratio, height: 1 })
  }
  return next ?? previous
}
