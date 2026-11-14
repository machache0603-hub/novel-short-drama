import { request } from './http'
export interface ImageReferenceLimits { maxReferences?: number; maxImageBytes?: number; maxTotalBytes?: number; maxRequestBytes?: number; autoCompress?: boolean; compressionThresholdBytes?: number; compressionMaxEdge?: number }
export type EffectiveImageReferenceLimits = Required<ImageReferenceLimits>
export interface ImageProvider { protocol: string; unitPrice?: string; id: string; name: string; base: string; publicBase: string; models: string[]; enabled: boolean; keyMasked: string; referenceLimits?: ImageReferenceLimits; effectiveReferenceLimits?: EffectiveImageReferenceLimits; referenceLimitsDefault?: boolean; revision?: string }
export interface ProviderForm { protocol: string; unitPrice: string; name: string; base: string; publicBase: string; models: string[]; key: string; referenceLimits?: ImageReferenceLimits; revision?: string }
export const listImageProviders = () => request<{list: ImageProvider[]; models: string[]}>('/api/admin/image-providers')
export const saveImageProvider = (id: string, form: ProviderForm) => request<ImageProvider>(`/api/admin/image-providers${id ? '/' + encodeURIComponent(id) : ''}`, {method: id ? 'PUT' : 'POST', body: JSON.stringify(form)})
export const enableImageProvider = (id: string, enabled: boolean) => request<void>(`/api/admin/image-providers/${encodeURIComponent(id)}/enabled`, {method:'PUT',body:JSON.stringify({enabled})})

export interface ImageModelCapabilities { resolutions: string[]; aspectRatios: string[]; qualities: string[]; maxReferences: number; defaultResolution: string; defaultQuality?: string; note?: string }
export interface DiscoveredImageModel { id: string; supported: boolean; capabilities?: ImageModelCapabilities; pricing?: {mode: string; basePrice?: string; modelRatio?: string; completionRatio?: string; groups?: string[]; source: string} }
export const discoverImageModels = (id: string, form: ProviderForm) => request<{models: DiscoveredImageModel[]; fetchedAt: string; pricingNotice?: string}>('/api/admin/image-providers/discover', {method:'POST',body:JSON.stringify({id,base:form.base,key:form.key,protocol:form.protocol})})
