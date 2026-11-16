import type { ApiVideoMode, ApiVideoModel } from '../../../api/workflow'
import { assetPreviewUrl } from '../../../api/asset'
import { imageNodeName, imageNodeReference } from './imageNaming'
import type { FlowEdge, FlowNode, NodeAttachment, VideoParams } from './types'
import { isCanvasVideoModel } from './videoExecutionAdapters'
import { CANVAS_IMAGE_BYTES, canvasVideoReferenceMode } from './canvasVideoReferences'

export const BROWSER_VIDEO_REFERENCE_HINT = '最多 9 张参考图 · JPG / PNG / WebP。本站个人账号连接单张 ≤30MB、合计 ≤200MB；豆包网页是否接受仍以页面校验为准。'

// 离线展示/旧服务兼容；正常由驱动 modes DTO 提供参数，避免前后端能力漂移。
export const H3_MODES: ApiVideoMode[] = [
  { id: 'text', name: '文生视频', workflow: 'minimax_h3_lightx2v_no_pic', durationMax: 15, promptMax: 200000, imageMin: 0, imageMax: 0, resolutions: ['480p', '768p'], seed: false },
  { id: 'omni', name: '全能参考', workflow: 'minimax_h3_lightx2v_v5', durationMax: 10, promptMax: 500000, imageMin: 1, imageMax: 9, resolutions: ['480p', '768p', '1080p'], seed: true },
  { id: 'frames', name: '首尾帧', workflow: 'minimax_h3_lightx2v', durationMax: 15, promptMax: 2000000, imageMin: 2, imageMax: 2, resolutions: ['480p', '768p'], seed: false },
]
export function videoModes(model?: ApiVideoModel) {
  return model?.modes ?? (model?.protocol === 'autodl-minimax-h3' ? H3_MODES : [])
}
export function currentVideoMode(model: ApiVideoModel | undefined, params: VideoParams) {
  const modes = videoModes(model)
  const id = params.mode || model?.defaultMode || modes.find((m) => m.workflow === model?.model)?.id || 'text'
  return modes.find((mode) => mode.id === id)
}

// 提交预检、批次及参考图匹配共用既有规则；画布协议按 core.js 的 UTF-16 长度校验。
export function videoPromptLengthError(text: string, model: ApiVideoModel | undefined, params: VideoParams) {
  if (isCanvasVideoModel(model) && text.length > 4000) return '画布协议提示词最多 4000 字符。'
  const mode = currentVideoMode(model, params)
  return mode?.promptMax && Array.from(text).length > mode.promptMax ? `提示词超过 ${mode.promptMax} 字` : ''
}

export function videoModeOptions(modes: ApiVideoMode[], value: string) {
  // Mode ids determine both the request contract and the input layout. Keep
  // these labels stable when an older provider returns a stale display name.
  const options = modes.map((mode) => ({
    value: mode.id as string,
    label: mode.id === 'omni' ? '全能参考' : mode.id === 'frames' ? '首尾帧' : mode.id === 'first' ? '首帧' : mode.name,
    disabled: false,
  }))
  if (value && !options.some((option) => option.value === value)) {
    options.unshift({ value, label: `${value}（不支持）`, disabled: true })
  }
  return options.length ? options : [{ value: '', label: '选择模式', disabled: true }]
}
export function changeVideoMode(params: VideoParams, mode: ApiVideoMode): VideoParams {
  return { ...params, mode: mode.id,
    ...(mode.aspectRatios ? {aspectRatio: mode.aspectRatios.includes(params.aspectRatio ?? '') ? params.aspectRatio : mode.aspectRatios[0]} : {}),
    durationSec: params.durationSec && params.durationSec >= (mode.durationMin ?? 1) && params.durationSec <= mode.durationMax && (!mode.durationOptions?.length || mode.durationOptions.includes(params.durationSec)) ? params.durationSec : 0,
    resolution: params.resolution && mode.resolutions.includes(params.resolution) ? params.resolution : '',
    seed: mode.seed ? params.seed : null,
    generateAudio: mode.generateAudio ? params.generateAudio : null,
    cameraMovement: mode.cameraMovements?.includes(params.cameraMovement ?? '') ? params.cameraMovement : '',
  }
}
export interface VideoReference extends NodeAttachment { sourceNodeId?: string; nodeId?: string; displayName?: string; previousAssetIds?: string[]; thumb: string; source: string; own: boolean }
export function collectVideoReferences(id: string, nodes: FlowNode[], edges: FlowEdge[]): VideoReference[] {
  const own = nodes.find((n) => n.id === id)
  const refs: VideoReference[] = [], seen = new Set<string>()
  for (const node of [own, ...edges.filter((e) => e.to === id && e.kind !== 'version').map((e) => nodes.find((n) => n.id === e.from))]) {
    if (!node) continue
    const linkedImage = node.role === 'image' && node.id !== id
    const selectedImage = node.role === 'image' ? imageNodeReference(node) : undefined
    const attachments = node.role === 'image' ? selectedImage ? [selectedImage] : [] : node.attachments ?? []
    for (const att of attachments) {
      if (att.kind !== 'img' || seen.has(att.assetId)) continue
      seen.add(att.assetId)
      refs.push({ ...att, thumb: assetPreviewUrl(att.assetId), source: node.id === id ? '已上传' : node.title, own: node.id === id, ...(node.id !== id ? { sourceNodeId: node.id } : {}), ...(linkedImage ? { nodeId: node.id, displayName: imageNodeName(node), previousAssetIds: node.imageHistory?.map(version => version.attachment.assetId) ?? [] } : {}) })
    }
  }
  return refs
}
export function videoParameterError(model: ApiVideoModel | undefined, params: VideoParams) {
  const mode = currentVideoMode(model, params)
  if (params.mode && videoModes(model).length && !mode) return '当前模型不支持该生成模式，请重新选择。'
  const duration = params.durationSec ?? 0
  if (duration && mode?.durationOptions?.length && !mode.durationOptions.includes(duration)) return `此模型时长只能选择 ${mode.durationOptions.join(' / ')} 秒。`
  if (!Number.isInteger(duration) || duration < 0 || (mode && (duration > mode.durationMax || (duration !== 0 && duration < (mode.durationMin ?? 1))))) return mode ? `时长请输入 ${mode.durationMin ?? 1}～${mode.durationMax} 的整数秒，留空使用默认值。` : '时长请输入正整数秒。'
  if (mode && params.resolution && !mode.resolutions.includes(params.resolution)) return '当前模式不支持已保存的分辨率，请重新选择。'
  if (params.aspectRatio && !(mode?.aspectRatios ?? ['9:16', '16:9', '1:1']).includes(params.aspectRatio)) return '请选择支持的画面比例。'
  if (params.seed != null && (!mode?.seed || !Number.isSafeInteger(params.seed) || params.seed < 1 || params.seed > 999999999999999)) return mode?.seed ? '随机种子需为 1～999999999999999 的整数。' : '当前模式未开放随机种子参数。'
  if (params.generateAudio != null && !mode?.generateAudio) return '当前模型不支持声音开关，请重新选择模型参数。'
  if (params.cameraMovement && !mode?.cameraMovements?.includes(params.cameraMovement)) return '当前模型不支持所选运镜方式。'
  return ''
}
export function videoReferenceError(mode: ApiVideoMode | undefined, params: VideoParams, refs: VideoReference[]) {
  if (!mode) return ''
  if (mode.id === 'first') return refs.some(r => r.assetId === params.firstFrameAssetId || r.previousAssetIds?.includes(params.firstFrameAssetId ?? '')) ? '' : '请选择首帧图片。'
  if (mode.id === 'frames') {
    if (!refs.some((r) => (r.assetId === params.firstFrameAssetId || r.previousAssetIds?.includes(params.firstFrameAssetId ?? ''))) || !refs.some((r) => (r.assetId === params.lastFrameAssetId || r.previousAssetIds?.includes(params.lastFrameAssetId ?? '')))) return '请分别选择首帧和尾帧图片。'
    return ''
  }
  if (refs.length < mode.imageMin || refs.length > mode.imageMax) return mode.id === 'text' ? '已添加参考图，请切换到全能参考或首尾帧。' : `全能参考需要 ${mode.imageMin}～${mode.imageMax} 张参考图。`
  return ''
}
export function referenceFileError(files: File[], limits = {count: 9, bytes: 5 * 1024 * 1024}) {
  if (files.length > limits.count) return `一次最多上传 ${limits.count} 张参考图。`
  if (files.some((f) => !['image/jpeg', 'image/png', 'image/webp'].includes(f.type))) return '参考图仅支持 JPG、PNG、WebP。'
  if (files.some((f) => !f.size || f.size > limits.bytes)) return `图片不能为空，且单张不能超过 ${limits.bytes / 1024 / 1024}MB。`
  return ''
}

export function videoReferenceLimits(model?: ApiVideoModel) {
  if (isCanvasVideoModel(model)) return {count: canvasVideoReferenceMode(model)?.imageMax ?? 0, bytes: CANVAS_IMAGE_BYTES}
  if (model?.protocol === 'doubao-browser') return {count: 9, bytes: 30 * 1024 * 1024}
  if (model?.protocol === 'yihong-seedance') return {count: Math.max(0, ...videoModes(model).map(mode => mode.imageMax)), bytes: 25 * 1024 * 1024}
  if (model?.protocol === 'miaowu-seedance') return {count: Math.max(0, ...videoModes(model).map(mode => mode.imageMax)), bytes: 30 * 1024 * 1024}
  return model?.protocol === 'seedance-video-tasks' ? {count: model.model?.startsWith('seedance-2.5') ? 30 : 9, bytes: 30 * 1024 * 1024} : {count: 9, bytes: 5 * 1024 * 1024}
}
