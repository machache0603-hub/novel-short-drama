import type { EffectiveImageReferenceLimits, ImageProvider, ImageReferenceLimits } from '../../../../api/imageProviders'

export const MiB = 1024 * 1024
export type LimitField = Exclude<keyof ImageReferenceLimits, 'autoCompress'>
export type ReferenceLimitDraft = Record<LimitField, string> & { autoCompress: '' | 'on' | 'off' }
export const limitFields: { key: LimitField; label: string; unit: string; min: number; max: number; defaultValue: string }[] = [
  { key: 'maxReferences', label: '参考图最多张数', unit: '张', min: 1, max: 32, defaultValue: '14' },
  { key: 'maxImageBytes', label: '单张原图上限', unit: 'MB', min: 1, max: 100, defaultValue: '50' },
  { key: 'maxTotalBytes', label: '原图合计上限', unit: 'MB', min: 1, max: 300, defaultValue: '80' },
  { key: 'maxRequestBytes', label: '最终请求体上限', unit: 'MB', min: 1, max: 512, defaultValue: '48' },
  { key: 'compressionThresholdBytes', label: '压缩触发阈值', unit: 'MB', min: 0.25, max: 100, defaultValue: '2' },
  { key: 'compressionMaxEdge', label: '压缩长边', unit: '像素', min: 512, max: 8192, defaultValue: '3072' },
]

export function referenceLimitDefaults(protocol: string): EffectiveImageReferenceLimits {
  return { maxReferences: 14, maxImageBytes: 50 * MiB, maxTotalBytes: 80 * MiB, maxRequestBytes: protocol === 'xuetianai' ? 0 : 48 * MiB, autoCompress: protocol !== 'xuetianai', compressionThresholdBytes: 2 * MiB, compressionMaxEdge: 3072 }
}

export function referenceLimitDraft(config?: ImageReferenceLimits): ReferenceLimitDraft {
  const draft = Object.fromEntries(limitFields.map(field => [field.key, config?.[field.key] === undefined ? '' : String(config[field.key]! / (field.unit === 'MB' ? MiB : 1))])) as ReferenceLimitDraft
  draft.autoCompress = config?.autoCompress === undefined ? '' : config.autoCompress ? 'on' : 'off'
  return draft
}

export function parseReferenceLimits(draft: ReferenceLimitDraft, protocol: string): { limits: ImageReferenceLimits; effective: EffectiveImageReferenceLimits; error: string; warning: string } {
  const limits: ImageReferenceLimits = {}
  const effective = referenceLimitDefaults(protocol)
  const result = (error = '', warning = '') => ({ limits, effective, error, warning })
  for (const field of limitFields) {
    if (protocol === 'xuetianai' && (field.key === 'compressionThresholdBytes' || field.key === 'compressionMaxEdge')) continue
    const value = draft[field.key].trim()
    if (!value) continue
    const entered = Number(value), stored = entered * (field.unit === 'MB' ? MiB : 1)
    if (!/^\d+(?:\.\d+)?$/.test(value) || !Number.isSafeInteger(stored) || entered < field.min || entered > field.max) return result(`${field.label}须为 ${field.min}～${field.max}${field.unit}，并对应整数${field.unit === 'MB' ? '字节数' : field.unit}。`)
    limits[field.key] = stored
    effective[field.key] = stored
  }
  if (protocol !== 'xuetianai' && draft.autoCompress) limits.autoCompress = effective.autoCompress = draft.autoCompress === 'on'
  if (effective.maxTotalBytes < effective.maxImageBytes) return result('原图合计上限不得小于单张原图上限。')
  if (protocol !== 'xuetianai' && effective.compressionThresholdBytes > effective.maxImageBytes) return result('压缩触发阈值不得超过单张原图上限；留空时阈值为 2MB。')
  const warning = !effective.autoCompress && effective.maxRequestBytes > 0 && effective.maxTotalBytes * 1.37 >= effective.maxRequestBytes ? '自动压缩未启用：原图合计上限 × 1.37 再加提示词可能超过请求体上限，部分参考图组合将无法提交。' : ''
  return result('', warning)
}

export function referenceLimitSummary(item: ImageProvider): string {
  const value = item.effectiveReferenceLimits ?? { ...referenceLimitDefaults(item.protocol), ...item.referenceLimits }
  const isDefault = item.referenceLimitsDefault ?? Object.values(item.referenceLimits ?? {}).every(value => value === undefined)
  return `${isDefault ? '默认限制' : '自定义限制'} · 最多 ${value.maxReferences} 张 · 单张 <${value.maxImageBytes / MiB}MB · 合计 <${value.maxTotalBytes / MiB}MB · 请求体${value.maxRequestBytes ? ` ≤${value.maxRequestBytes / MiB}MB` : '不额外限制'}${item.protocol === 'xuetianai' ? '' : ` · 压缩${value.autoCompress ? `开启（>${value.compressionThresholdBytes / MiB}MB，长边 ${value.compressionMaxEdge}px）` : '关闭'}`}`
}
