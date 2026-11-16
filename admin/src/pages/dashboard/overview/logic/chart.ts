// 注册趋势图与火花线的纯几何计算:组件只负责把结果渲染成 SVG。
// 图表规范:柱宽 ≤22px、顶端 4px 圆角(基线端方角)、段间 2px 表面缝、细线实线网格。
import type { TrendPoint } from '../../../../api/admin'

export const TREND_W = 620
export const TREND_H = 236
export const SPARK_W = 120
export const SPARK_H = 26

const M = { l: 30, r: 12, t: 16, b: 26 }
const BAR_MAX = 22
const SEG_GAP = 2
const TIP_W = 122

// 顶端圆角、底边直角的柱段路径
function roundTopPath(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.min(r, w / 2, h)
  return (
    `M${x} ${y + h}V${y + rr}Q${x} ${y} ${x + rr} ${y}` +
    `H${x + w - rr}Q${x + w} ${y} ${x + w} ${y + rr}V${y + h}Z`
  )
}

export interface TrendBar {
  date: string
  day: string // MM-DD
  email: number
  phone: number
  total: number
  emailRect: { x: number; y: number; w: number; h: number } | null // 双段时的底段(方角)
  emailPath: string | null // 仅邮箱时的整柱(圆顶)
  phonePath: string | null // 顶段(圆顶)
  topY: number
  hit: { x: number; y: number; w: number; h: number }
  tipX: number
}

export interface TrendGeometry {
  grid: { y: number; x1: number; x2: number; labelX: number; label: string }[]
  bars: TrendBar[]
  xLabels: { x: number; y: number; text: string }[]
  endLabel: { x: number; y: number; text: string } | null
  tipW: number
}

export function buildTrend(points: TrendPoint[]): TrendGeometry {
  const plotW = TREND_W - M.l - M.r
  const plotH = TREND_H - M.t - M.b
  const totals = points.map((p) => p.email + p.phone)
  const step = Math.max(1, Math.ceil(Math.max(...totals, 1) / 3))
  const yMax = step * 3
  const grid = [0, 1, 2, 3].map((n) => ({
    y: M.t + plotH - ((n * step) / yMax) * plotH,
    x1: M.l,
    x2: TREND_W - M.r,
    labelX: M.l - 7,
    label: String(n * step),
  }))
  const band = points.length > 0 ? plotW / points.length : plotW
  const barW = Math.min(BAR_MAX, Math.max(6, band - 10))
  const bars: TrendBar[] = points.map((p, i) => {
    const bandX = M.l + band * i
    const x = bandX + (band - barW) / 2
    const hEmail = (p.email / yMax) * plotH
    const hPhone = (p.phone / yMax) * plotH
    const yEmail = M.t + plotH - hEmail
    let emailRect: TrendBar['emailRect'] = null
    let emailPath: string | null = null
    let phonePath: string | null = null
    let topY = M.t + plotH
    if (p.email > 0 && p.phone > 0) {
      emailRect = { x, y: yEmail, w: barW, h: hEmail }
      topY = yEmail - SEG_GAP - hPhone
      phonePath = roundTopPath(x, topY, barW, hPhone, 4)
    } else if (p.email > 0) {
      topY = yEmail
      emailPath = roundTopPath(x, topY, barW, hEmail, 4)
    } else if (p.phone > 0) {
      topY = M.t + plotH - hPhone
      phonePath = roundTopPath(x, topY, barW, hPhone, 4)
    }
    return {
      date: p.date,
      day: p.date.slice(5),
      email: p.email,
      phone: p.phone,
      total: p.email + p.phone,
      emailRect,
      emailPath,
      phonePath,
      topY,
      hit: { x: bandX, y: M.t, w: band, h: plotH },
      tipX: Math.min(bandX + band + 6, TREND_W - TIP_W - 4),
    }
  })
  const xLabels = bars
    .map((b, i) => ({ bar: b, index: i }))
    .filter(({ index }) => index % 2 === 0 || index === bars.length - 1)
    .map(({ bar }) => ({ x: bar.hit.x + band / 2, y: TREND_H - 8, text: bar.day }))
  const last = bars[bars.length - 1]
  const endLabel =
    last && last.total > 0
      ? { x: last.hit.x + band / 2, y: last.topY - 6, text: String(last.total) }
      : null
  return { grid, bars, xLabels, endLabel, tipW: TIP_W }
}

export interface SparkGeometry {
  line: string
  last: string
  dot: { x: number; y: number }
}

// 火花线:每日新增合计,末段与端点用主色强调
export function buildSpark(points: TrendPoint[]): SparkGeometry | null {
  if (points.length < 2) return null
  const totals = points.map((p) => p.email + p.phone)
  const max = Math.max(...totals, 1)
  const pts = totals.map((v, i) => [
    (i / (totals.length - 1)) * (SPARK_W - 8) + 4,
    SPARK_H - 4 - (v / max) * (SPARK_H - 9),
  ])
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('')
  const [ax, ay] = pts[pts.length - 2]
  const [bx, by] = pts[pts.length - 1]
  return {
    line,
    last: `M${ax.toFixed(1)} ${ay.toFixed(1)}L${bx.toFixed(1)} ${by.toFixed(1)}`,
    dot: { x: bx, y: by },
  }
}
