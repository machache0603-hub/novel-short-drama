import type { PublicVideoModel, VideoApiKey } from '../../../api/videoApi'

export const MAX_ACTIVE_KEYS = 20
const MODE_NAMES: Record<string, string> = { text: '文生视频', omni: '全能参考', first: '首帧驱动', frames: '首尾帧' }

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : '操作失败，请稍后重试'
}

function dateLabel(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('zh-CN', { hour12: false })
}

export function keyRows(keys: VideoApiKey[]) {
  return keys.map(key => ({
    ...key,
    masked: `${key.prefix}••••••••`,
    created: dateLabel(key.createdAt),
    revoked: key.revokedAt ? dateLabel(key.revokedAt) : '',
  }))
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : null
}

export function modelCapabilities(model?: PublicVideoModel) {
  const raw = model?.capabilities
  const modes = objectValue(raw)?.modes
  if (!Array.isArray(modes)) return []
  return modes.flatMap((value, index) => {
    const mode = objectValue(value)
    if (!mode) return []
    const options = Array.isArray(mode.duration_options) ? mode.duration_options.filter(value => typeof value === 'number') : []
    const min = typeof mode.duration_min === 'number' ? mode.duration_min : 0
    const max = typeof mode.duration_max === 'number' ? mode.duration_max : 0
    const duration = options.length ? `${options.join(' / ')} 秒` : max > 0
      ? min === max ? `${max} 秒` : `${min > 0 ? `${min}–` : '≤'}${max} 秒` : '见模型能力接口'
    const resolutions = Array.isArray(mode.resolutions) ? mode.resolutions.filter(value => typeof value === 'string').join(' / ') : ''
    const ratios = Array.isArray(mode.aspect_ratios) ? mode.aspect_ratios.filter(value => typeof value === 'string').join(' / ') : ''
    const references = [
      typeof mode.image_max === 'number' && mode.image_max > 0 ? `图片 ≤ ${mode.image_max}` : '',
      typeof mode.video_max === 'number' && mode.video_max > 0 ? `视频 ≤ ${mode.video_max}` : '',
      typeof mode.audio_max === 'number' && mode.audio_max > 0 ? `音频 ≤ ${mode.audio_max}` : '',
    ].filter(Boolean).join(' · ') || '不支持参考素材'
    return [{
      id: String(index),
      name: typeof mode.mode === 'string' ? MODE_NAMES[mode.mode] ?? mode.mode : '视频生成',
      duration, resolutions: resolutions || '见模型能力接口', references, ratios,
      prompt: typeof mode.prompt_max === 'number' && mode.prompt_max > 0 ? `提示词 ≤ ${mode.prompt_max} 字` : '未提供提示词上限',
    }]
  })
}

export function apiExamples(origin: string, modelId: string) {
  return [
    {
      id: 'models', title: '1. 查看可用模型', method: 'GET', path: '/v1/models',
      help: '先查看公开模型 ID 和 capabilities。各模型支持的时长、分辨率和素材数量不同。',
      code: `curl "${origin}/v1/models" \\\n  -H "Authorization: Bearer $VIDEO_API_KEY"`,
    },
    {
      id: 'create', title: '2. 创建视频任务', method: 'POST', path: '/v1/videos',
      help: '每个新任务使用唯一 Idempotency-Key；网络超时重试时复用原键和原请求，避免重复创建。示例使用模型默认参数。',
      code: `curl "${origin}/v1/videos" \\\n  -H "Authorization: Bearer $VIDEO_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -H "Idempotency-Key: replace-with-a-unique-task-id" \\\n  -d '${JSON.stringify({ model: modelId, prompt: '一只橘猫在窗台伸懒腰，镜头缓慢推近' }, null, 2)}'`,
    },
    {
      id: 'query', title: '3. 查询与下载', method: 'GET', path: '/v1/videos/{id}',
      help: '保存创建时返回的 id，每 5 秒查询一次。queued / in_progress 时继续等待，completed 后下载；failed 查看 error，interrupted 联系管理员核对原任务。',
      code: `curl "${origin}/v1/videos/替换为任务ID" \\\n  -H "Authorization: Bearer $VIDEO_API_KEY"\n\ncurl "${origin}/v1/videos/替换为任务ID/content" \\\n  -H "Authorization: Bearer $VIDEO_API_KEY" \\\n  -o result.mp4`,
    },
    {
      id: 'upload', title: '4. 上传参考素材', method: 'POST', path: '/v1/uploads',
      help: '本地图片、视频或音频用 file 字段上传，将返回的 id 填入 media[].file_id；也可直接使用无需登录的公网 HTTPS 文件链接。',
      code: `curl "${origin}/v1/uploads" \\\n  -H "Authorization: Bearer $VIDEO_API_KEY" \\\n  -F "file=@./reference.png"`,
    },
  ]
}

export const MEDIA_EXAMPLE = `"media": [
  { "type": "reference_image", "file_id": "as_替换为图片ID" },
  { "type": "reference_video", "file_id": "as_替换为视频ID" },
  { "type": "reference_audio", "url": "https://your-files.example/ref.mp3" }
]`
