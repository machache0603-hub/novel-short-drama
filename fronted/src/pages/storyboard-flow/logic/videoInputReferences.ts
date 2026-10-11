import type { NodeAttachment } from './types'
import type { VideoReference } from './videoModes'
import type { AttachRefMeta } from './refInput'

export interface VideoInputReference extends AttachRefMeta { assetId: string; source: string }

// 展示使用文件原名，图片仍使用资产 ID 记号；同名文件不会因名称匹配而串引用。
export function videoInputReferences(refs: VideoReference[], attachments: NodeAttachment[]): VideoInputReference[] {
  return [
    ...refs.map((ref) => ({ ...ref, token: ref.nodeId ? `{{图片:${ref.nodeId}:${ref.name}}}` : `{{参考图:${ref.assetId}}}` })),
    ...attachments.filter((att) => att.kind !== 'img').map((att) => ({
      ...att, thumb: '', source: '本任务附件', token: `{{附件:${att.name}}}`,
    })),
  ]
}

export function videoInputMetas(refs: VideoReference[], attachments: NodeAttachment[]): AttachRefMeta[] {
  return [
    ...videoInputReferences(refs, attachments),
    ...refs.flatMap(ref => (ref.previousAssetIds ?? []).filter(id => !refs.some(item => item.assetId === id && item.own)).map(id => ({ ...ref, token: `{{参考图:${id}}}` }))),
    ...attachments.map((att) => ({ ...att, thumb: refs.find((ref) => ref.assetId === att.assetId)?.thumb ?? '' })),
  ]
}
