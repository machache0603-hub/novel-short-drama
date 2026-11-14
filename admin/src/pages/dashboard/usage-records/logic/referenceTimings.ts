import type { ReferenceTiming, UsageRecord } from '../../../../api/usageRecords'

const stages = [
  ['downloadMs', '服务器下载'], ['pageTransferMs', '送入页面'], ['pageValidationMs', '页面校验'], ['sdkUploadMs', 'SDK 上传'],
  ['authorizationMs', '页面申请授权'], ['serverUploadMs', '服务器 POST 上传'], ['bindingMs', '引用绑定'],
] as const

export function referenceTimingView(record: UsageRecord) {
  const values = record.canvas?.diagnostic?.referenceTimings ?? record.browser?.referenceTimings ?? []
  return values.filter(value => Number.isInteger(value.referenceIndex) && value.referenceIndex >= 0 && value.referenceIndex <= 10)
    .toSorted((a, b) => a.referenceIndex - b.referenceIndex).map(value => ({
      id: `${value.referenceIndex}:${value.assetId}:${value.sha256}`,
      title: `第 ${value.referenceIndex + 1} 份参考素材`,
      assetId: value.assetId,
      sha256: value.sha256,
      fields: [
        { label: '传输字节', value: Number.isSafeInteger(value.bytes) && value.bytes > 0 ? `${value.bytes.toLocaleString()} 字节` : '未记录' },
        ...stages.filter(([key]) => value[key] !== undefined).map(([key, label]) => ({ label, value: milliseconds(value, key) })),
      ],
    }))
}

function milliseconds(value: ReferenceTiming, key: keyof ReferenceTiming) {
  const ms = value[key]
  return typeof ms === 'number' && Number.isSafeInteger(ms) && ms >= 0 && ms <= 86_400_000 ? `${ms.toLocaleString()} ms` : '未记录'
}
