import type { ApiImageConfig, ApiImageModel, ApiImageQuality, ApiVideoModel } from '../../../api/workflow'
import type { FlowNode, VideoParams } from './types'
import { fillVideoDefaults } from './videoDefaults'
import { changeVideoMode, videoModes } from './videoModes'

export type TaskModelKind = 'text' | 'image' | 'video'
export type ImageTaskParameters = Pick<ApiImageConfig, 'aspectRatio' | 'resolution' | 'quality'>
export type VideoTaskParameters = Omit<VideoParams, 'firstFrameAssetId' | 'lastFrameAssetId'>
export type TaskModelPreferences = Partial<Record<TaskModelKind, string>> & {
  imageSettings?: { model: string; params: ImageTaskParameters }
  videoSettings?: { model: string; params: VideoTaskParameters }
}
type ModelNode = Pick<FlowNode, 'role' | 'io' | 'model' | 'imageDisplayOnly' | 'mediaDisplayOnly'>
const STORAGE_KEY = 'mojian-flow-task-models:v1:user:'

export function taskModelKind(node: Partial<ModelNode>): TaskModelKind | null {
  if (node.imageDisplayOnly || node.mediaDisplayOnly) return null
  if (node.role === 'image' || node.role === 'video') return node.role
  return node.io || node.role === 'input' || node.role === 'output' ? null : 'text'
}

// Manual selections and explicit generation become a preference. Creation,
// duplication, previews and history restoration never change it. Keep unavailable identities
// so the existing model picker can ask the user to reselect instead of rebinding.
export function createTaskModelPreferences() {
  const memory = new Map<number, TaskModelPreferences>()
  const unsaved = new Set<number>()
  function read(userId?: number): TaskModelPreferences {
    if (!userId || !Number.isSafeInteger(userId) || userId < 1) return {}
    if (unsaved.has(userId)) return memory.get(userId) ?? {}
    try {
      const stored = localStorage.getItem(`${STORAGE_KEY}${userId}`)
      if (stored == null) return memory.get(userId) ?? {}
      const parsed: unknown = JSON.parse(stored)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const result: TaskModelPreferences = {}
        for (const kind of ['text', 'image', 'video'] as const) {
          const value = (parsed as Record<string, unknown>)[kind]
          if (typeof value === 'string' && value.trim()) result[kind] = value
        }
        const record = parsed as Record<string, unknown>
        for (const kind of ['image', 'video'] as const) {
          const settings = record[`${kind}Settings`]
          if (!settings || typeof settings !== 'object' || Array.isArray(settings)) continue
          const { model, params } = settings as Record<string, unknown>
          if (typeof model !== 'string' || !model.trim() || !params || typeof params !== 'object' || Array.isArray(params)) continue
          if (kind === 'image') result.imageSettings = { model, params: imageTaskParameters(params) }
          else result.videoSettings = { model, params: videoTaskParameters(params) }
        }
        memory.set(userId, result)
        return result
      }
    } catch { /* Blocked storage still keeps this session's explicit selection. */ }
    return memory.get(userId) ?? {}
  }
  function remember(userId: number | undefined, kind: TaskModelKind, model: string, params?: ApiImageConfig | VideoParams, imageModel?: ApiImageModel) {
    if (!userId || !Number.isSafeInteger(userId) || userId < 1 || !model.trim()) return
    const next = { ...read(userId), [kind]: model }
    if (params !== undefined) {
      if (kind === 'image') next.imageSettings = { model, params: imageTaskParameters(params, imageModel) }
      if (kind === 'video') next.videoSettings = { model, params: videoTaskParameters(params) }
    }
    memory.set(userId, next)
    try { localStorage.setItem(`${STORAGE_KEY}${userId}`, JSON.stringify(next)); unsaved.delete(userId) } catch { unsaved.add(userId) }
  }
  return { read, remember, rememberParameters: remember }
}

// Copy a small allowlist, never prompts, references, frame IDs or task results.
// An empty snapshot deliberately replaces the previous one ("automatic").
export function imageTaskParameters(value: unknown, model?: ApiImageModel): ImageTaskParameters {
  const source = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const result: ImageTaskParameters = {}
  const capabilities = model?.capabilities
  if (typeof source.aspectRatio === 'string' && /^\d{1,4}:\d{1,4}$/.test(source.aspectRatio) && (!capabilities || capabilities.aspectRatios.includes(source.aspectRatio))) result.aspectRatio = source.aspectRatio
  if (typeof source.resolution === 'string' && /^(?:512|0\.5K|1K|2K|4K|8K)$/.test(source.resolution) && (!capabilities || capabilities.resolutions.includes(source.resolution))) result.resolution = source.resolution
  const aliases: Record<string, ApiImageQuality> = { standard: 'medium', hd: 'high' }
  let quality = source.quality
  if (typeof quality === 'string' && capabilities && !capabilities.qualities.includes(quality) && aliases[quality] && capabilities.qualities.includes(aliases[quality])) quality = aliases[quality]
  if (typeof quality === 'string' && ['auto', 'low', 'medium', 'high', 'xhigh', 'max', 'standard', 'hd'].includes(quality) && (!capabilities || capabilities.qualities.includes(quality))) result.quality = quality as ApiImageQuality
  return result
}

export function videoTaskParameters(value: unknown, model?: ApiVideoModel): VideoTaskParameters {
  const source = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const result: VideoTaskParameters = {}
  if (typeof source.mode === 'string' && ['text', 'omni', 'frames', 'first'].includes(source.mode)) result.mode = source.mode as VideoParams['mode']
  if (typeof source.durationSec === 'number' && Number.isSafeInteger(source.durationSec) && source.durationSec >= 0 && source.durationSec <= 86400) result.durationSec = source.durationSec
  if (typeof source.aspectRatio === 'string' && (source.aspectRatio === 'adaptive' || /^\d{1,4}:\d{1,4}$/.test(source.aspectRatio))) result.aspectRatio = source.aspectRatio
  if (typeof source.resolution === 'string' && /^[\da-zA-Z.]{1,16}$/.test(source.resolution)) result.resolution = source.resolution
  if (typeof source.seed === 'number' && Number.isSafeInteger(source.seed) && source.seed >= 1 && source.seed <= 999999999999999) result.seed = source.seed
  if (typeof source.generateAudio === 'boolean') result.generateAudio = source.generateAudio
  if (typeof source.cameraMovement === 'string' && ['auto', 'fixed'].includes(source.cameraMovement)) result.cameraMovement = source.cameraMovement
  const modes = videoModes(model)
  if (!model || !modes.length) return result
  const mode = modes.find(item => item.id === result.mode) || modes.find(item => item.id === model.defaultMode) || modes[0]
  const normalized = changeVideoMode(result, mode)
  if (!mode.aspectRatios && normalized.aspectRatio && !['9:16', '16:9', '1:1'].includes(normalized.aspectRatio)) delete normalized.aspectRatio
  return fillVideoDefaults(normalized, model)
}

export function newTaskModel(seed: Partial<ModelNode>, nodes: readonly ModelNode[], preferences: TaskModelPreferences, initialTextModel = ''): string {
  const kind = taskModelKind(seed)
  if (!kind) return ''
  if (seed.model) return seed.model
  if (preferences[kind]) return preferences[kind]
  const previous = nodes.findLast(node => taskModelKind(node) === kind && !!node.model)
  return previous?.model || (kind === 'text' ? initialTextModel : '')
}

export function newTaskSettings(seed: Partial<FlowNode>, nodes: readonly FlowNode[], preferences: TaskModelPreferences, initialTextModel = '', videoModels: readonly ApiVideoModel[] = [], imageModels: readonly ApiImageModel[] = []): Pick<FlowNode, 'model' | 'image' | 'video'> {
  const model = newTaskModel(seed, nodes, preferences, initialTextModel)
  const kind = taskModelKind(seed)
  if (kind !== 'image' && kind !== 'video') return { model }
  // Explicit template/duplicate configurations retain their own intent.
  if (seed.model || seed.image || seed.video) return { model, ...(seed.image ? { image: structuredClone(seed.image) } : {}), ...(seed.video ? { video: { ...seed.video } } : {}) }
  if (!model) return { model }
  const previous = nodes.findLast(node => taskModelKind(node) === kind && node.model === model)
  if (kind === 'image') {
    const stored = preferences.imageSettings
    return { model, image: imageTaskParameters(stored?.model === model ? stored.params : previous?.image, imageModels.find(item => item.ref === model)) }
  }
  const stored = preferences.videoSettings
  return { model, video: videoTaskParameters(stored?.model === model ? stored.params : previous?.video, videoModels.find(item => item.ref === model)) }
}
