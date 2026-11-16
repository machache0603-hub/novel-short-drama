import { request } from './http'
export interface ModelPrice { mode: string; unitPrice?: string; inputPrice?: string; outputPrice?: string; resolutionPrices?: Record<string,string>; maxOutputTokens?: number; outputTokenParameter?: string; supportsTools?: boolean }
export interface UpstreamPriceReference {
 status: 'available' | 'unavailable' | 'removed'
 upstreamModel?: string
 upstreamName?: string
 mode: string
 currency?: 'CNY' | 'USD'
 unitPrice?: string
 inputPrice?: string
 outputPrice?: string
 resolutionPrices?: Record<string,string>
 sourceUrl?: string
 sourceLabel?: string
 updatedAt?: string
 group?: string
 note?: string
}
export interface ModelPriceRow { model: string; mode: string; billingModes?: string[]; resolutions?: string[]; price?: ModelPrice; textOutput?: { defaultMaxTokens: number; parameters: string[] }; notice?: string; upstreamReference?: UpstreamPriceReference; upstream?: { mode: string; basePrice?: string; modelRatio?: string; completionRatio?: string } }
export interface ModelPrices { models: ModelPriceRow[]; revision: string }
export interface ModelPriceReferences { references: Record<string, UpstreamPriceReference>; fetchedAt: string }
export interface UpstreamCatalogOffer { label: string; group?: string; reference: UpstreamPriceReference; unit?: string; extras?: { label: string; amount: string; unit: string }[] }
export interface UpstreamCatalogModel { model: string; name: string; configured: boolean; offers: UpstreamCatalogOffer[]; rule?: string; sourceUrl: string; note?: string }
export interface UpstreamCatalog { status: 'available' | 'unavailable'; message?: string; models: UpstreamCatalogModel[]; references: Record<string, UpstreamPriceReference>; fetchedAt: string; sourceUrl?: string }
export const getUpstreamCatalog = (kind: string, id: string, signal?: AbortSignal) => request<UpstreamCatalog>(`/api/admin/model-prices/${kind}/${encodeURIComponent(id)}/catalog`, { cache: 'no-store', signal })
export const getModelPrices = (kind: string, id: string) => request<ModelPrices>(`/api/admin/model-prices/${kind}/${encodeURIComponent(id)}`)
export const getModelPriceReferences = (kind: string, id: string, signal?: AbortSignal) => request<ModelPriceReferences>(`/api/admin/model-prices/${kind}/${encodeURIComponent(id)}/references`, { cache: 'no-store', signal })
export const saveModelPrices = (kind: string, id: string, revision: string, prices: Record<string, ModelPrice>) => request<{saved: boolean}>(`/api/admin/model-prices/${kind}/${encodeURIComponent(id)}`, {method: 'PUT', body: JSON.stringify({revision, prices})})
