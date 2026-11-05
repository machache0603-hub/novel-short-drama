import { assetPreviewUrl } from '../../../api/asset'
import type { NodeMedia } from './types'

// Opt in at the card, never replace the canonical media URL or attachment ID.
export function mediaDisplaySource(media: NodeMedia, canvasPreview: boolean): string {
  return canvasPreview && media.kind === 'image' && media.assetId ? assetPreviewUrl(media.assetId) : media.url
}
