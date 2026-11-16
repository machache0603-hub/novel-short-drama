// 趋势图组件 hook:几何缓存 + 悬停/聚焦列状态。
import { useMemo, useState } from 'react'
import type { TrendPoint } from '../../../../api/admin'
import { buildTrend } from './chart'

export function useTrendChart(points: TrendPoint[]) {
  const geo = useMemo(() => buildTrend(points), [points])
  const [hover, setHover] = useState(-1)
  return {
    geo,
    hover,
    onEnter: (i: number) => setHover(i),
    onLeave: () => setHover(-1),
  }
}
