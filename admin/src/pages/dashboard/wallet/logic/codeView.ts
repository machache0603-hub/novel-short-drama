// 兑换码筛选、批次汇总与导出（纯函数）。导出只含尾号，不含完整兑换码。
import type { RedeemCode } from '../../../../api/wallet'
import { codeStateKey, type CodeStateKey } from '../../../../utils/money.ts'

export const codeStatusOptions: { value: '' | CodeStateKey; label: string }[] = [
  { value: '', label: '全部状态' },
  { value: 'unused', label: '未使用' },
  { value: 'redeemed', label: '已兑换' },
  { value: 'disabled', label: '已停用' },
  { value: 'expired', label: '已过期' },
]

export const codeStatusLabel: Record<CodeStateKey, string> = { unused: '未使用', redeemed: '已兑换', disabled: '已停用', expired: '已过期' }

export interface CodeFilters { query: string; status: string }

export function filterCodes(codes: RedeemCode[], filters: CodeFilters, now = Date.now()) {
  const terms = filters.query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  return codes.filter(code => {
    if (filters.status && codeStateKey(code, now) !== filters.status) return false
    const text = `${code.label} ${code.last4} ${code.usedBy ?? ''} ${code.amount}`.toLocaleLowerCase()
    return terms.every(term => text.includes(term))
  })
}

export interface CodeBatch {
  key: string
  label: string
  createdAt: string
  amounts: string[]
  total: number
  unused: number
  redeemed: number
  inactive: number
}

// 同一次创建的兑换码共享备注与创建时间（精确到秒）。
export function batchKey(code: RedeemCode) {
  return `${code.label}\u0000${code.createdAt.slice(0, 19)}`
}

export function summarizeBatches(codes: RedeemCode[], now = Date.now()): CodeBatch[] {
  const batches = new Map<string, CodeBatch>()
  for (const code of codes) {
    const key = batchKey(code)
    const batch = batches.get(key) ?? { key, label: code.label, createdAt: code.createdAt, amounts: [], total: 0, unused: 0, redeemed: 0, inactive: 0 }
    if (!batch.amounts.includes(code.amount)) batch.amounts.push(code.amount)
    batch.total += 1
    const state = codeStateKey(code, now)
    if (state === 'unused') batch.unused += 1
    else if (state === 'redeemed') batch.redeemed += 1
    else batch.inactive += 1
    batches.set(key, batch)
  }
  return [...batches.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export function codeTotals(codes: RedeemCode[], now = Date.now()) {
  let unusedAmount = 0
  const counts = { total: codes.length, unused: 0, redeemed: 0, inactive: 0 }
  for (const code of codes) {
    const state = codeStateKey(code, now)
    if (state === 'unused') { counts.unused += 1; unusedAmount += Number(code.amount) || 0 }
    else if (state === 'redeemed') counts.redeemed += 1
    else counts.inactive += 1
  }
  return { ...counts, unusedAmount: unusedAmount.toFixed(2).replace(/\.?0+$/, '') }
}

const csvCell = (value: unknown) => `"${String(value ?? '').replaceAll('"', '""')}"`

export function codesCSV(codes: RedeemCode[], now = Date.now()) {
  const rows = codes.map(code => [
    `****${code.last4}`, code.amount, codeStatusLabel[codeStateKey(code, now)], code.label, code.createdAt, code.expiresAt || '永久', code.usedBy ?? '', code.usedAt ?? '',
  ].map(csvCell).join(','))
  return ['尾号,面额,状态,批次备注,创建时间,有效期,兑换用户,兑换时间', ...rows].join('\n')
}

export function createdCSV(codes: RedeemCode[]) {
  return '金额,兑换码,备注,有效期\n' + codes.filter(c => c.code).map(c => [c.amount, c.code, c.label, c.expiresAt || '永久'].map(csvCell).join(',')).join('\n')
}

export function downloadText(text: string, name: string) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function shortTime(value?: string) {
  if (!value) return '—'
  const time = new Date(value)
  return Number.isNaN(time.getTime()) ? value : time.toLocaleString('zh-CN', { hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}
