import type { ApiAsset } from '../../../api/asset'
import type { NodeAttachment } from './types'

// 上传接口逐项回传。存储路径为避免覆盖而加序号，画布仍使用用户原文件名。
// 这里只按原请求序号映射，不使用可能重名的文件名查找资产。
export function uploadedAttachmentNames(assets: ApiAsset[], files: Pick<File, 'name'>[]): NodeAttachment[] {
  if (assets.length !== files.length || assets.some(asset => !asset.id)) throw new Error('上传结果不完整，请先查看资产库后重新选择素材。')
  const seen = new Set<string>()
  return assets.flatMap((asset, index) => {
    if (seen.has(asset.id)) return []
    seen.add(asset.id)
    return [{ assetId: asset.id, name: files[index].name || asset.name, kind: asset.kind, mime: asset.mime, size: asset.size }]
  })
}
