import { request } from './http'
export interface ModelPrice { mode: string; unitPrice?: string; inputPrice?: string; outputPrice?: string }
export interface ModelPriceRow { model: string; mode: string; price?: ModelPrice; notice?: string; upstream?: { mode: string; basePrice?: string; modelRatio?: string; completionRatio?: string } }
export interface ModelPrices { models: ModelPriceRow[]; revision: string }
export const getModelPrices = (kind: string, id: string) => request<ModelPrices>(`/api/admin/model-prices/${kind}/${encodeURIComponent(id)}`)
export const saveModelPrices = (kind: string, id: string, revision: string, prices: Record<string, ModelPrice>) => request<{saved: boolean}>(`/api/admin/model-prices/${kind}/${encodeURIComponent(id)}`, {method: 'PUT', body: JSON.stringify({revision, prices})})
