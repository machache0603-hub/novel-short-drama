import type { FinanceDay } from '../../../../api/finance'
import { CHART_H, CHART_W } from '../logic/financeView'
import { useFinanceChart } from '../logic/useFinanceChart'
import styles from '../styles/financeChart.module.css'

// 入账与消费折线：同一纵轴，末端直接标注，悬停或键盘聚焦显示当日读数，可切换数据表。
export default function FinanceChart({ trend }: { trend: FinanceDay[] }) {
  const { geo, active, column, table, enter, leave, toggleTable, placeTooltip } = useFinanceChart(trend)
  return (
    <div className={styles.wrap}>
      <div className={styles.legendRow}>
        <div className={styles.legend} aria-hidden="true">
          <span><i className={styles.incomeKey} />入账（充值 + 兑换）</span>
          <span><i className={styles.consumptionKey} />生成消费</span>
        </div>
        <button type="button" className={styles.tableToggle} aria-pressed={table} onClick={toggleTable}>{table ? '查看图表' : '查看数据表'}</button>
      </div>
      {table ? (
        <div className={styles.tableWrap} role="region" aria-label="每日收支数据表" tabIndex={0}>
          <table>
            <thead><tr><th>日期</th><th>入账</th><th>消费</th><th>退款</th></tr></thead>
            <tbody>{geo.columns.map(day => <tr key={day.date}><td>{day.date}</td><td>{day.income}</td><td>{day.consumption}</td><td>{day.refund}</td></tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className={styles.plot} onMouseLeave={leave}>
          <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} className={styles.svg} role="img" aria-label="每日入账与生成消费折线图，数值可切换为数据表查看">
            {geo.ticks.map(tick => (
              <g key={tick.y}>
                <line className={styles.grid} x1={geo.left} x2={geo.right} y1={tick.y} y2={tick.y} />
                <text className={styles.tick} x={geo.left - 8} y={tick.y + 4} textAnchor="end">{tick.label}</text>
              </g>
            ))}
            {geo.xLabels.map(label => <text key={label.text} className={styles.tick} x={label.x} y={geo.bottom + 18} textAnchor="middle">{label.text}</text>)}
            {column && <line className={styles.crosshair} x1={column.x} x2={column.x} y1={geo.top} y2={geo.bottom} />}
            <path className={styles.income} d={geo.incomePath} />
            <path className={styles.consumption} d={geo.consumptionPath} />
            {column && <>
              <circle className={styles.incomeDot} cx={column.x} cy={column.incomeY} r={4.5} />
              <circle className={styles.consumptionDot} cx={column.x} cy={column.consumptionY} r={4.5} />
            </>}
            {geo.endLabels.map(label => <text key={label.key} className={styles.endLabel} x={label.x} y={label.y}>{label.text}</text>)}
            {geo.columns.map((day, index) => (
              <rect
                key={day.date}
                className={styles.hit}
                x={day.x - day.width / 2}
                y={geo.top}
                width={day.width}
                height={geo.bottom - geo.top}
                tabIndex={0}
                aria-label={`${day.date} 入账 ${day.income}，消费 ${day.consumption}，退款 ${day.refund}`}
                onMouseEnter={() => enter(index)}
                onFocus={() => enter(index)}
                onBlur={leave}
              />
            ))}
          </svg>
          {column && active >= 0 && (
            <div ref={placeTooltip} className={styles.tooltip} aria-hidden="true">
              <b>{column.date}</b>
              <span><i className={styles.incomeKey} />入账 <strong>{column.income}</strong></span>
              <span><i className={styles.consumptionKey} />消费 <strong>{column.consumption}</strong></span>
              <span className={styles.muted}>退款 {column.refund}</span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
