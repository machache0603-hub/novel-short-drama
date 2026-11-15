import { assetPreviewUrl } from '../../../api/asset'
import { imageNodeName, imageNodeReference } from './imageNaming'
import type { FlowController } from './useStoryboardFlow'
import type { NodeAttachment } from './types'

export interface CanvasMentionItem { nodeId: string; label: string; image: NodeAttachment; thumb: string }
export interface ComposerReferenceSources {
  scope: string
  canvas: () => CanvasMentionItem[]
  add: (items: NodeAttachment[], sourceId?: string) => boolean
  openAssets: (accept: (items: NodeAttachment[]) => boolean, cancel: () => void) => void
}

// 仅在打开菜单时读取画布；新选择按源节点跟随采用版本，已有固定资产引用保持原样。
export function composerReferenceSources(flow: FlowController, nodeId: string): ComposerReferenceSources {
  return {
    scope: `${flow.wfId}:${nodeId}`,
    canvas: () => flow.nodes.flatMap(node => {
      const image = node.role === 'image' && node.id !== nodeId ? imageNodeReference(node) : undefined
      return image ? [{ nodeId: node.id, label: imageNodeName(node), image, thumb: assetPreviewUrl(image.assetId) }] : []
    }),
    add: (items, sourceId) => flow.addMentionReferences(nodeId, items, sourceId),
    openAssets: (accept, cancel) => flow.openMentionAssetPicker(nodeId, accept, cancel),
  }
}
