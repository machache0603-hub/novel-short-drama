import type { ApiImageCapabilities, ApiImageReferenceLimits } from '../../../api/workflow'

const MiB = 1024 * 1024
const positiveInteger = (value: number | undefined, fallback: number) => Number.isSafeInteger(value) && value! > 0 ? value! : fallback

// 旧服务器只发布 maxReferences；缺少新字段时继续使用原来的 50 / 80MB 校验。
export function imageReferenceLimits(capabilities?: Pick<ApiImageCapabilities, 'maxReferences' | 'referenceLimits'>): ApiImageReferenceLimits {
  return {
    maxReferences: positiveInteger(capabilities?.referenceLimits?.maxReferences, positiveInteger(capabilities?.maxReferences, 14)),
    maxImageBytes: positiveInteger(capabilities?.referenceLimits?.maxImageBytes, 50 * MiB),
    maxTotalBytes: positiveInteger(capabilities?.referenceLimits?.maxTotalBytes, 80 * MiB),
  }
}

export function imageReferenceUploadBatches<T extends { size: number }>(files: T[]): T[][] {
  // 资产接口的 256MiB 限制包含 multipart 字段，为文件名／路径和分隔符预留空间。
  const batchBytes = 255 * MiB
  const batches: T[][] = []
  let batch: T[] = [], bytes = 0
  for (const file of files) {
    if (file.size > 200 * MiB) throw new Error('资产上传单张最多 200MB。')
    if (batch.length && bytes + file.size > batchBytes) { batches.push(batch); batch = []; bytes = 0 }
    batch.push(file); bytes += file.size
  }
  if (batch.length) batches.push(batch)
  return batches
}
