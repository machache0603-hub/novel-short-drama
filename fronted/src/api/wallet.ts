import { request } from './http'
export interface Usage { durationSec?: number; pricingMode?: string; unitPrice?: string; inputPrice?: string; outputPrice?: string; inputTokens?: number; outputTokens?: number; costSource?: string; taskId?: string; status?: string; estimatedCost?: string; actualCost?: string; refundedCost?: string; tokens?: number; settled: boolean }
export interface WalletEntry { id: string; amount: string; balance: string; kind: string; reason: string; createdAt: string }
export interface WalletCharge { id: string; label: string; usage: Usage; createdAt: string }
export interface WalletAccount { available: string; balance: string; held?: string; unpricedReviewCount?: number; currency: string; entries: WalletEntry[]; charges: WalletCharge[] }
export const getWallet = (signal?: AbortSignal) => request<WalletAccount>('/api/wallet', { signal })
export const redeemWallet = (code: string) => request<WalletAccount>('/api/wallet/redeem', { method: 'POST', body: JSON.stringify({ code }) })
