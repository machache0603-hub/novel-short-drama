import { request } from './http'
import { adminViewAPIPath } from '../utils/adminView'
import type { BillingSettlement } from '../types/billing'
export interface Usage { billing?: BillingSettlement; durationSec?: number; pricingMode?: string; unitPrice?: string; inputPrice?: string; outputPrice?: string; inputTokens?: number; outputTokens?: number; costSource?: string; taskId?: string; status?: string; estimatedCost?: string; actualCost?: string; refundedCost?: string; tokens?: number; settled: boolean }
export interface WalletFunds { businessId: string; label: string; authorizedMicros: number; reservedMicros: number; debitedMicros: number; refundedMicros: number; state: string; createdAt: string }
export interface WalletEntry { id: string; amount: string; balance: string; kind: string; reason: string; createdAt: string }
export interface WalletCharge { id: string; label: string; usage: Usage; createdAt: string }
export interface WalletAccount { available: string; balance: string; held?: string; unpricedReviewCount?: number; currency: string; entries: WalletEntry[]; charges: WalletCharge[]; funds?: WalletFunds[] }
export const getWallet = (signal?: AbortSignal) => request<WalletAccount>('/api/wallet', { signal })
export const redeemWallet = (code: string) => request<WalletAccount>('/api/wallet/redeem', { method: 'POST', body: JSON.stringify({ code }) })

/** 余额推送的内容：只有余额数字，不含流水和扣费明细。 */
export interface WalletBalance { available: string; held: string; balance: string; unpricedReviewCount: number; currency: string }
export function walletBalanceOf(value: unknown): WalletBalance | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const item = value as Record<string, unknown>
  if (typeof item.available !== 'string' || typeof item.balance !== 'string') return null
  return { available: item.available, balance: item.balance, held: typeof item.held === 'string' ? item.held : '0', unpricedReviewCount: Number(item.unpricedReviewCount) || 0, currency: typeof item.currency === 'string' ? item.currency : 'CNY' }
}
/**
 * 读取余额推送流：连上先收到当前余额，之后每次变动收到新余额。
 * 服务器不支持推送（返回的不是事件流）时返回 unsupported，由调用方改用定时读取；服务器按时断开时返回 ended。
 */
export async function streamWalletBalance(signal: AbortSignal, receive: (value: WalletBalance) => void): Promise<'ended' | 'unsupported'> {
  const response = await fetch(adminViewAPIPath('/api/wallet/events'), { credentials: 'include', headers: { Accept: 'text/event-stream' }, signal })
  if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/event-stream')) { await response.body?.cancel().catch(() => {}); return 'unsupported' }
  const reader = response.body.getReader(), decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const chunk = await reader.read()
      buffer += decoder.decode(chunk.value, { stream: !chunk.done }).replace(/\r\n/g, '\n')
      if (buffer.length > 64 * 1024) throw new Error('余额推送数据异常')
      let boundary: number
      while ((boundary = buffer.indexOf('\n\n')) >= 0) {
        const lines = buffer.slice(0, boundary).split('\n'); buffer = buffer.slice(boundary + 2)
        if (lines.find(line => line.startsWith('event:'))?.slice(6).trim() !== 'balance') continue
        const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
        const value = walletBalanceOf(JSON.parse(data))
        if (value) receive(value)
      }
      if (chunk.done) return 'ended'
    }
  } finally { reader.releaseLock() }
}
