import { request } from './http'
export interface VideoCatalogModel { model: string; error?: string; modes?: { resolutions?: string[] }[]; pricingMode?: string; unitPrice?: string; resolutionPrices?: Record<string,string> }
export interface VideoProvider { id: string; name: string; protocol: string; base: string; publicBase: string; models: string[]; enabled: boolean; keyMasked: string; autoSync?: boolean; syncedAt?: string; syncAttemptAt?: string; syncError?: string; catalog?: VideoCatalogModel[] }
export interface ProviderForm { name: string; protocol: string; base: string; publicBase: string; models: string[]; key: string; autoSync?: boolean }
export const listVideoProviders = () => request<{list: VideoProvider[]; protocols: string[]; modelsByProtocol: Record<string,string[]>}>('/api/admin/video-providers')
export const saveVideoProvider = (id: string, form: ProviderForm) => request<VideoProvider>(`/api/admin/video-providers${id ? '/' + encodeURIComponent(id) : ''}`, {method: id ? 'PUT' : 'POST', body: JSON.stringify(form)})
export const enableVideoProvider = (id: string, enabled: boolean) => request<void>(`/api/admin/video-providers/${encodeURIComponent(id)}/enabled`, {method:'PUT',body:JSON.stringify({enabled})})
export const syncVideoProvider = (id: string) => request<VideoProvider>(`/api/admin/video-providers/${encodeURIComponent(id)}/sync`, {method:'POST'})
