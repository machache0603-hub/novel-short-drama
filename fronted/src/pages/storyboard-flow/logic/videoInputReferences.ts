import type { NodeAttachment } from './types'
import type { VideoReference } from './videoModes'
import type { AttachRefMeta } from './refInput'
import { referenceDisplayName } from './referenceDisplay'
import { imageNodeToken } from './imageNaming'

export interface VideoInputReference extends AttachRefMeta { assetId: string; source: string }

// 图片任务用当前标题展示与传输，记号按节点 ID 绑定而不按重名标签认图。
export function videoInputReferences(refs: VideoReference[], attachments: NodeAttachment[]): VideoInputReference[] {
  return [
    ...refs.map((ref) => ({ ...ref, name: referenceDisplayName(ref), nodeId: ref.displayName !== undefined || ref.previousAssetIds ? ref.nodeId : undefined, token: ref.nodeId ? imageNodeToken(ref.nodeId, ref.name) : `{{参考图:${ref.assetId}}}` })),
    ...attachments.filter((att) => att.kind !== 'img').map((att) => ({
      ...att, thumb: '', source: '本任务附件', token: `{{附件:${att.name}}}`,
    })),
  ]
}

export function videoInputMetas(refs: VideoReference[], attachments: NodeAttachment[]): AttachRefMeta[] {
  return [
    ...videoInputReferences(refs, attachments),
    ...refs.flatMap(ref => (ref.previousAssetIds ?? []).filter(id => !refs.some(item => item.assetId === id && item.own)).map(id => ({ ...ref, name: referenceDisplayName(ref), token: `{{参考图:${id}}}` }))),
    ...attachments.map((att) => ({ ...att, thumb: refs.find((ref) => ref.assetId === att.assetId)?.thumb ?? '' })),
  ]
}
