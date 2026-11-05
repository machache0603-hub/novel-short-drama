import type { NodeResult } from './nodeResults'
import { imageQualityLabel } from './imageParameters'

export function resultParameters(result?: NodeResult): string {
  const p = result?.params
  if (!p) return ''
  const quality = imageQualityLabel(p.quality)
  return [p.aspectRatio, p.resolution, quality ? `质量：${quality}` : null,
    p.durationSec != null ? `${p.durationSec} 秒` : null,
    p.mode === 'omni' ? '全能参考' : p.mode === 'frames' ? '首尾帧' : p.mode === 'first' ? '首帧' : p.mode === 'text' ? '文生视频' : null,
    p.seed != null ? `Seed ${p.seed}` : null,
    p.generateAudio != null ? p.generateAudio ? '有声' : '无声' : null,
    p.cameraMovement === 'fixed' ? '固定镜头' : p.cameraMovement === 'auto' ? '自动运镜' : null,
  ].filter(Boolean).join(' · ')
}
