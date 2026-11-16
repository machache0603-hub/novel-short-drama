import { useCallback, useState } from 'react'
import type { FinanceDay } from '../../../../api/finance'
import { CHART_W, financeChart } from './financeView'

// 悬停 / 键盘聚焦某一天显示读数；可切换为数据表视图（色彩对比不足时的替代读法）。
export function useFinanceChart(trend: FinanceDay[]) {
  const [active, setActive] = useState(-1)
  const [table, setTable] = useState(false)
  const geo = financeChart(trend)
  const column = active >= 0 ? geo.columns[active] : null
  const left = column ? `${(column.x / CHART_W) * 100}%` : '0%'
  // 提示框位置写入 CSS 变量（不使用内联 style 属性）。
  const placeTooltip = useCallback((el: HTMLDivElement | null) => { el?.style.setProperty('--tip-left', left) }, [left])
  return {
    geo, active, column, table,
    enter: (index: number) => setActive(index),
    leave: () => setActive(-1),
    toggleTable: () => setTable(value => !value),
    placeTooltip,
  }
}
