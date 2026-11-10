import { assetPreviewUrl } from '../../../api/asset'
import { currentImage } from './imageTask'
import type { FlowController } from './useStoryboardFlow'
import type { NodeAttachment } from './types'

export interface CanvasMentionItem { nodeId: string; label: string; image: NodeAttachment; thumb: string }
export interface ComposerReferenceSources {
  scope: string
  canvas: () => CanvasMentionItem[]
  add: (items: NodeAttachment[], sourceId?: string) => boolean
  openAssets: (accept: (items: NodeAttachment[]) => boolean, cancel: () => void) => void
}

// Read the canvas only while its submenu is open. Picking a picture copies its
// current asset reference; it does not create an execution dependency.
export function composerReferenceSources(flow: FlowController, nodeId: string): ComposerReferenceSources {
  return {
    scope: `${flow.wfId}:${nodeId}`,
    canvas: () => flow.nodes.flatMap(node => {
      const image = node.role === 'image' && node.id !== nodeId ? currentImage(node)?.attachment : undefined
      return image ? [{ nodeId: node.id, label: node.title || image.name, image, thumb: assetPreviewUrl(image.assetId) }] : []
    }),
    add: (items, sourceId) => flow.addMentionReferences(nodeId, items, sourceId),
    openAssets: (accept, cancel) => flow.openMentionAssetPicker(nodeId, accept, cancel),
  }
}
