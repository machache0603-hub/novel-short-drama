import type { VideoApiKey, VideoApiModels, VideoApiRoute } from '../../../../api/videoApi'
const modeNames: Record<string, string> = { text: '文生视频', omni: '全能参考', first: '首帧驱动', frames: '首尾帧' }

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : '操作失败，请稍后重试'
}

function dateLabel(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('zh-CN', { hour12: false })
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : null
}

function stringList(value: unknown) {
  return Array.isArray(value) ? value.filter(item => typeof item === 'string').join(' / ') : ''
}

export function capabilityRows(route?: VideoApiRoute) {
  if (!route) return []
  const source = route.capabilities
  const modes = objectValue(source)?.modes
  if (!Array.isArray(modes)) return []
  return modes.flatMap((item, index) => {
    const mode = objectValue(item)
    if (!mode) return []
    const durations = Array.isArray(mode.duration_options) ? mode.duration_options.filter(item => typeof item === 'number') : []
    const duration = durations.length ? durations.join(' / ') + ' 秒'
      : typeof mode.duration_max === 'number' && mode.duration_max > 0
        ? mode.duration_min === mode.duration_max ? `${mode.duration_max} 秒` : `${typeof mode.duration_min === 'number' && mode.duration_min > 0 ? mode.duration_min + '–' : '≤'}${mode.duration_max} 秒`
        : '以模型接口返回为准'
    const references = [
      typeof mode.image_max === 'number' && mode.image_max > 0 ? `图片 ≤ ${mode.image_max}` : '',
      typeof mode.video_max === 'number' && mode.video_max > 0 ? `视频 ≤ ${mode.video_max}` : '',
      typeof mode.audio_max === 'number' && mode.audio_max > 0 ? `音频 ≤ ${mode.audio_max}` : '',
    ].filter(Boolean).join(' · ') || '无参考素材'
    return [{
      id: String(index),
      name: typeof mode.mode === 'string' ? modeNames[mode.mode] ?? mode.mode : '视频生成',
      duration,
      resolution: stringList(mode.resolutions) || '以模型接口返回为准',
      references,
      prompt: typeof mode.prompt_max === 'number' && mode.prompt_max > 0 ? `提示词 ≤ ${mode.prompt_max} 字` : '未提供提示词上限',
    }]
  })
}

export function modelRows(data: VideoApiModels) {
  const routes = new Map(data.routes.map(route => [route.ref, route]))
  return data.models.map(model => {
    const route = routes.get(model.routeRef)
    return {
      ...model,
      routeName: route?.name ?? '映射分组当前不可用',
      upstreamModel: route?.model ?? model.routeRef,
      route,
      priceDescription: model.priceDescription ?? route?.priceDescription,
      ready: !!route,
      status: !model.enabled ? '已停用' : route ? '已发布' : '分组不可用',
      updated: dateLabel(model.updatedAt),
    }
  })
}

export function keyRows(keys: VideoApiKey[]) {
  return keys.map(key => ({
    ...key,
    masked: `${key.prefix}••••••••`,
    created: dateLabel(key.createdAt),
    revoked: key.revokedAt ? dateLabel(key.revokedAt) : '',
  }))
}

export function quickStart(origin: string, model: string) {
  return `curl "${origin}/v1/models" \\\n  -H "Authorization: Bearer $VIDEO_API_KEY"\n\ncurl "${origin}/v1/videos" \\\n  -H "Authorization: Bearer $VIDEO_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -H "Idempotency-Key: 每个新任务的唯一标识" \\\n  -d '${JSON.stringify({ model, prompt: '一只橘猫在窗边伸懒腰' })}'`
}

export function mappingTone(model: { enabled: boolean; ready: boolean }): 'neutral' | 'success' | 'danger' {
  return !model.enabled ? 'neutral' : model.ready ? 'success' : 'danger'
}
