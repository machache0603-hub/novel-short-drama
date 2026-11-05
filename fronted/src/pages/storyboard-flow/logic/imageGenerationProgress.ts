import type { FlowNode } from './types'
import { currentImage } from './imageTask'

const STAGE_PROGRESS: Record<string, number> = {
  queued: 0, submitting: 10, generating: 30, downloading: 80, saving: 90, publishing: 95,
}

// This is completed workflow stages, never a fabricated upstream/time estimate.
// The server owns generation; the canvas only adds the final display-ready gate.
export function imageGenerationProgress(node: FlowNode, displayedAssets?: ReadonlyMap<string, unknown>) {
  const generation = node.imageGeneration
  if (node.role !== 'image' || !generation) return undefined
  if (generation.status === 'running' && generation.paused) return undefined
  if (generation.status === 'running') {
    const reported = generation.progress
    const value = typeof reported === 'number' && Number.isFinite(reported)
      ? Math.min(99, Math.max(0, Math.floor(reported)))
      : STAGE_PROGRESS[generation.phase ?? ''] ?? 10
    return { value, label: imageProgressLabel(value), assetId: undefined }
  }
  if (generation.status !== 'succeeded') return undefined
  const result = node.imageHistory?.find(version => version.id === generation.id)
  const target = generation.resultAssetId || result?.attachment.assetId
  // Old saved nodes without an identifiable generation result keep their legacy
  // preview behavior rather than interpreting an unrelated attachment as success.
  if (!target) return undefined
  const currentAsset = currentImage(node)?.attachment.assetId
  if (currentAsset !== target && node.imageHistory?.some(version => version.attachment.assetId === target)) return undefined
  if (currentAsset === target && displayedAssets?.has(target)) return undefined
  return { value: 99, label: imageProgressLabel(99), assetId: target }
}

export function imageProgressLabel(value: number) { return `生成中 · 阶段进度 ${value}%` }
