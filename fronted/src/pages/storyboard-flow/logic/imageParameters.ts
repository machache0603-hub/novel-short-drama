import type { ApiImageConfig, ApiImageModel, ApiImageQuality } from '../../../api/workflow'
import type { VideoParameterOption } from './useVideoParameterSelect'
import { imageReferenceLimits } from './imageReferenceLimits'

const legacyRatios = ['1:1', '16:9', '9:16', '3:2', '2:3', '4:3', '3:4']
const legacyResolutions = ['1K', '2K', '4K']
const legacyQualities = ['standard', 'hd']
const qualityNames: Record<string, string> = { standard: '标准', hd: '高清', auto: '自动', low: '低质量', medium: '中等质量', high: '高质量', xhigh: '超高质量', max: '极致质量' }
const legacyQualityAliases: Record<string, ApiImageQuality> = { standard: 'medium', hd: 'high' }

export function imageQualityLabel(quality: unknown): string {
  return typeof quality === 'string' ? qualityNames[quality] ?? quality : ''
}

function qualityValue(model: ApiImageModel | undefined, config: ApiImageConfig | undefined): string {
  const allowed = model?.capabilities?.qualities
  if (allowed?.length === 0) return ''
  const saved = config?.quality
  const alias = saved && legacyQualityAliases[saved]
  if (saved && allowed && !allowed.includes(saved) && alias && allowed.includes(alias)) return alias
  return saved || model?.capabilities?.defaultQuality || (allowed ?? legacyQualities)[0] || ''
}

function choices(allowed: string[], value: string, disabled: boolean, labels: Record<string, string> = {}): VideoParameterOption[] {
  const options = allowed.map(item => ({ value: item, label: labels[item] ?? item, disabled }))
  if (value && !allowed.includes(value)) options.push({ value, label: `${labels[value] ?? value}（不支持，请重选）`, disabled: true })
  return options
}

// Old server responses have no capabilities. Preserve their established controls
// until an updated model catalog supplies explicit limits, including [] quality.
export function imageParameterView(model: ApiImageModel | undefined, config: ApiImageConfig | undefined, referenceCount: number, disabled: boolean) {
  const capabilities = model?.capabilities
  const allowedRatios = capabilities?.aspectRatios ?? legacyRatios
  const allowedResolutions = capabilities?.resolutions ?? legacyResolutions
  const allowedQualities = capabilities?.qualities ?? legacyQualities
  const ratio = config?.aspectRatio || '1:1'
  const resolution = config?.resolution || capabilities?.defaultResolution || '1K'
  const combinations = capabilities?.aspectRatiosByResolution
  const resolutionRatios = combinations?.[resolution] ?? allowedRatios
  const quality = qualityValue(model, config)
  const issues: string[] = []
  if (!allowedResolutions.includes(resolution)) issues.push(`当前模型仅支持 ${allowedResolutions.join(' / ') || '管理员配置的分辨率'}，已保存的 ${resolution} 不支持，请重新选择分辨率。`)
  if (!allowedRatios.includes(ratio)) issues.push(`当前模型不支持已保存的 ${ratio} 比例，请重新选择。`)
  if (allowedRatios.includes(ratio) && allowedResolutions.includes(resolution) && !resolutionRatios.includes(ratio)) issues.push(`当前模型的 ${resolution} 不支持 ${ratio}，请调整分辨率或比例。`)
  if (quality && !allowedQualities.includes(quality)) issues.push('当前模型不支持已保存的图片质量，请重新选择。')
  const referenceMaximum = imageReferenceLimits(capabilities).maxReferences
  if (capabilities && referenceCount > referenceMaximum) issues.push(`当前模型最多支持 ${referenceMaximum} 张参考图，已添加 ${referenceCount} 张，请移除多余图片或断开对应连线。`)
  return {
    ratio, resolution, quality,
    ratios: choices(allowedRatios.filter(value => resolutionRatios.includes(value)), ratio, disabled),
    resolutions: choices(allowedResolutions, resolution, disabled).map(option => {
      const unsupported = !(combinations?.[option.value] ?? allowedRatios).includes(ratio)
      return unsupported ? { ...option, disabled: true, label: `${option.label}（不支持当前比例）` } : option
    }),
    qualities: choices(allowedQualities, quality, disabled, qualityNames),
    fixedQuality: allowedQualities.length === 0 ? '由模型决定' : '',
    parameterError: issues.join(' '),
    capabilityNote: capabilities?.note ?? '',
  }
}

// Explicit capabilities define new submissions; preserve unsupported drafts for
// correction and old history as recorded. Legacy values normalize only when the
// selected protocol actually supports the corresponding quality.
export function imageQualityPatch(model: ApiImageModel | undefined, config?: ApiImageConfig): Partial<ApiImageConfig> {
  if (!model?.capabilities) return {}
  if (model.capabilities.qualities.length === 0) return { quality: undefined }
  return { quality: qualityValue(model, config) as ApiImageQuality }
}
