import { assetPreviewUrl } from '../api/asset'
export function mediaPosterUrl(url: string | undefined, assetId?: string, size: 256 | 512 | 1024 | 2048 = 512): string | undefined {
  if (assetId) return assetPreviewUrl(assetId, size)
  const path = (url || '').split('?')[0]
  return /^\/api\/(?:admin\/users\/\d+\/view\/)?assets\/[^/]+\/raw$/.test(path) ? path.replace(/\/raw$/, `/preview?size=${size}`) : undefined
}
export function imagePreviewUrl(url: string | undefined, assetId?: string, size: 256 | 512 | 1024 | 2048 = 512) { return mediaPosterUrl(url, assetId, size) || url }
