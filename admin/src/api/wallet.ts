import { request } from './http'
import type { BillingSettlement } from '../types/billing'
export interface Usage { billing?: BillingSettlement; taskId?: string; status?: string; estimatedCost?: string; actualCost?: string; refundedCost?: string; tokens?: number; settled: boolean }
export interface WalletFunds { businessId: string; label: string; authorizedMicros: number; reservedMicros: number; debitedMicros: number; refundedMicros: number; state: string; createdAt: string }
export interface WalletEntry { id: string; amount: string; balance: string; kind: string; reason: string; createdAt: string }
export interface WalletCharge { id: string; label: string; usage: Usage; createdAt: string }
export interface WalletAccount { available: string; balance: string; currency: string; entries: WalletEntry[]; charges: WalletCharge[]; funds?: WalletFunds[] }
export interface RedeemCode { id: string; code?: string; last4: string; amount: string; label: string; createdAt: string; expiresAt?: string; usedBy?: number; usedAt?: string; disabled: boolean }
export interface CodeRequest { amount: string; count: number; label: string; expiresAt: string; requestId: string }
export const getUserWallet = (id: number) => request<WalletAccount>(`/api/admin/users/${id}/wallet`)
export const adjustWallet = (id: number, amount: string, reason: string, requestId: string) => request<WalletAccount>(`/api/admin/users/${id}/wallet`, { method: 'POST', body: JSON.stringify({ amount, reason, requestId }) })
export const listWalletCodes = () => request<RedeemCode[]>('/api/admin/wallet/codes')
export const createWalletCodes = (body: CodeRequest) => request<RedeemCode[]>('/api/admin/wallet/codes', { method: 'POST', body: JSON.stringify(body) })
export const disableWalletCode = (id: string) => request<null>(`/api/admin/wallet/codes/${encodeURIComponent(id)}`, { method: 'DELETE' })
export const reconcileWallet = (userId: number, id: string, amount: string, reason: string) => request<WalletAccount>(`/api/admin/users/${userId}/wallet/charges/${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify({ amount, reason }) })
