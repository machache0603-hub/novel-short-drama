import { useMemo } from 'react'
import type { TrendPoint } from '../../../../api/admin'
import { buildSpark } from './chart'

export function useSparkLine(points: TrendPoint[]) {
  return useMemo(() => buildSpark(points), [points])
}
