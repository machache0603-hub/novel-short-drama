import type { TrendPoint } from '../../../../api/admin'
import { TREND_H, TREND_W } from '../logic/chart'
import { useTrendChart } from '../logic/useTrendChart'
import styles from '../styles/trendChart.module.css'

interface Props {
  points: TrendPoint[]
}

// 近 N 日注册趋势:按渠道堆叠柱,悬停/键盘聚焦整列读数,数据表孪生兜底。
export default function TrendChart({ points }: Props) {
  const { geo, hover, onEnter, onLeave } = useTrendChart(points)
  const active = hover >= 0 ? geo.bars[hover] : null
  return (
    <div className={styles.wrap}>
      <svg
        viewBox={`0 0 ${TREND_W} ${TREND_H}`}
        className={styles.svg}
        role="img"
        aria-label="近14日新增注册堆叠柱状图,邮箱与手机号两渠道,数值见下方数据表"
      >
        {geo.grid.map((g) => (
          <g key={g.label}>
            <line className={styles.grid} x1={g.x1} y1={g.y} x2={g.x2} y2={g.y} />
            <text className={styles.tick} x={g.labelX} y={g.y + 3.5} textAnchor="end">
              {g.label}
            </text>
          </g>
        ))}
        {geo.bars.map((b, i) => (
          <g key={b.date} className={hover >= 0 && hover !== i ? styles.dimBar : undefined}>
            {b.emailRect && (
              <rect
                className={styles.email}
                x={b.emailRect.x}
                y={b.emailRect.y}
                width={b.emailRect.w}
                height={b.emailRect.h}
              />
            )}
            {b.emailPath && <path className={styles.email} d={b.emailPath} />}
            {b.phonePath && <path className={styles.phone} d={b.phonePath} />}
          </g>
        ))}
        {geo.xLabels.map((l) => (
          <text key={l.text} className={styles.xlabel} x={l.x} y={l.y} textAnchor="middle">
            {l.text}
          </text>
        ))}
        {geo.endLabel && (
          <text
            className={styles.endLabel}
            x={geo.endLabel.x}
            y={geo.endLabel.y}
            textAnchor="middle"
          >
            {geo.endLabel.text}
          </text>
        )}
        {geo.bars.map((b, i) => (
          <rect
            key={b.date}
            className={styles.hit}
            x={b.hit.x}
            y={b.hit.y}
            width={b.hit.w}
            height={b.hit.h}
            tabIndex={0}
            aria-label={`${b.date} 邮箱 ${b.email} 手机号 ${b.phone} 合计 ${b.total}`}
            onMouseEnter={() => onEnter(i)}
            onMouseLeave={onLeave}
            onFocus={() => onEnter(i)}
            onBlur={onLeave}
          />
        ))}
        {active && (
          <g className={styles.tipLayer} transform={`translate(${active.tipX} 14)`}>
            <rect className={styles.tipBox} width={geo.tipW} height={66} rx={8} />
            <text className={styles.tipTitle} x={10} y={17}>
              {active.date}
            </text>
            <rect className={styles.email} x={10} y={25} width={8} height={8} rx={2} />
            <text className={styles.tipText} x={23} y={33}>
              邮箱 {active.email}
            </text>
            <rect className={styles.phone} x={10} y={39} width={8} height={8} rx={2} />
            <text className={styles.tipText} x={23} y={47}>
              手机号 {active.phone}
            </text>
            <text className={styles.tipTitle} x={10} y={61}>
              合计 {active.total}
            </text>
          </g>
        )}
      </svg>
      <details className={styles.twin}>
        <summary>查看数据表</summary>
        <table>
          <thead>
            <tr>
              <th>日期</th>
              <th>邮箱</th>
              <th>手机号</th>
              <th>合计</th>
            </tr>
          </thead>
          <tbody>
            {geo.bars.map((b) => (
              <tr key={b.date}>
                <td>{b.date}</td>
                <td>{b.email}</td>
                <td>{b.phone}</td>
                <td>{b.total}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  )
}
