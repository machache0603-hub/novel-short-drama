// 收支统计展示：KPI、环比、折线几何（两条序列：入账 / 消费，共用一个纵轴）。
import type { FinanceDay, FinanceSummary, FinanceTotals } from '../../../../api/finance'
import { adminMoney } from '../../../../utils/money'

function delta(current: string, previous?: string) {
  if (previous === undefined) return ''
  const now = Number(current), before = Number(previous)
  if (!Number.isFinite(now) || !Number.isFinite(before) || before === 0) return ''
  const change = ((now - before) / Math.abs(before)) * 100
  return `${change >= 0 ? '+' : ''}${change.toFixed(1)}% 较上期`
}

export function financeKpis(data: FinanceSummary) {
  const t: FinanceTotals = data.totals, p = data.previous
  return [
    { key: 'income', label: '入账（充值 + 兑换）', value: adminMoney(String(Number(t.recharge) + Number(t.redeem))), note: `充值 ${adminMoney(t.recharge)} · 兑换 ${adminMoney(t.redeem)}`, delta: p ? delta(String(Number(t.recharge) + Number(t.redeem)), String(Number(p.recharge) + Number(p.redeem))) : '' },
    { key: 'consumption', label: '生成消费', value: adminMoney(t.consumption), note: `扣费请求 ${t.chargedRequests} 次`, delta: delta(t.consumption, p?.consumption) },
    { key: 'refund', label: '失败退款', value: adminMoney(t.refund), note: '生成失败自动退还', delta: delta(t.refund, p?.refund) },
    { key: 'net', label: '净消费', value: adminMoney(t.net), note: `付费用户 ${t.payingUsers} 位`, delta: delta(t.net, p?.net) },
  ]
}

export const CHART_W = 760
export const CHART_H = 240
const PAD = { left: 52, right: 64, top: 16, bottom: 28 }

function niceMax(value: number) {
  if (value <= 0) return 1
  const exponent = 10 ** Math.floor(Math.log10(value))
  const step = [1, 2, 2.5, 5, 10].find(n => n * exponent >= value) ?? 10
  return step * exponent
}

export function financeChart(trend: FinanceDay[]) {
  const income = trend.map(day => Number(day.income) || 0)
  const consumption = trend.map(day => Number(day.consumption) || 0)
  const max = niceMax(Math.max(0, ...income, ...consumption))
  const width = CHART_W - PAD.left - PAD.right
  const height = CHART_H - PAD.top - PAD.bottom
  const x = (index: number) => PAD.left + (trend.length <= 1 ? width / 2 : (index / (trend.length - 1)) * width)
  const y = (value: number) => PAD.top + height - (value / max) * height
  const path = (values: number[]) => values.map((value, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(value).toFixed(1)}`).join(' ')
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(ratio => ({ y: y(max * ratio), label: adminMoney(String(+(max * ratio).toFixed(2))) }))
  const labelEvery = Math.max(1, Math.ceil(trend.length / 8))
  const last = trend.length - 1
  return {
    incomePath: path(income),
    consumptionPath: path(consumption),
    ticks,
    left: PAD.left,
    right: CHART_W - PAD.right,
    bottom: CHART_H - PAD.bottom,
    top: PAD.top,
    xLabels: trend.map((day, index) => ({ x: x(index), text: day.date.slice(5), show: index % labelEvery === 0 || index === last })).filter(label => label.show),
    columns: trend.map((day, index) => ({
      x: x(index), width: trend.length <= 1 ? width : width / (trend.length - 1),
      date: day.date, income: adminMoney(day.income), consumption: adminMoney(day.consumption), refund: adminMoney(day.refund),
      incomeY: y(income[index]), consumptionY: y(consumption[index]),
    })),
    endLabels: last >= 0 ? endLabels(x(last) + 8, y(income[last]), y(consumption[last])) : [],
  }
}

// 末端直接标注：两条线终点过近时上下错开，避免文字重叠。
function endLabels(x: number, incomeY: number, consumptionY: number) {
  const gap = 13
  let a = incomeY, b = consumptionY
  if (Math.abs(a - b) < gap) {
    const middle = (a + b) / 2
    const incomeAbove = incomeY <= consumptionY
    a = middle + (incomeAbove ? -gap / 2 : gap / 2)
    b = middle + (incomeAbove ? gap / 2 : -gap / 2)
  }
  return [
    { key: 'income', x, y: a + 4, text: '入账' },
    { key: 'consumption', x, y: b + 4, text: '消费' },
  ]
}

export function kindName(kind: string) {
  return kind === 'text' ? '文本' : kind === 'image' ? '图片' : '视频'
}
