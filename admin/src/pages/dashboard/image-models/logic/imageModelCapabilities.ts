import type { DiscoveredImageModel } from '../../../../api/imageProviders'

const qualityLabels: Record<string, string> = { auto: '上游默认', low: '低', medium: '中', high: '高', xhigh: '超高', max: '极致', standard: '标准', hd: '高清' }

export function imageModelCapabilitiesLabel(model: DiscoveredImageModel): string {
  if (!model.supported || !model.capabilities) return ''
  const { resolutions, aspectRatios, qualities, maxReferences, note } = model.capabilities
  const size = resolutions.length === 1 ? `固定 ${resolutions[0]}` : resolutions.join(' / ')
  const quality = qualities.length ? qualities.map(value => qualityLabels[value] ?? value).join(' / ') : '由模型决定'
  return [size, `比例 ${aspectRatios.join('、')}`, `质量 ${quality}`, `本站最多 ${maxReferences} 张参考图`, note].filter(Boolean).join(' · ')
}
