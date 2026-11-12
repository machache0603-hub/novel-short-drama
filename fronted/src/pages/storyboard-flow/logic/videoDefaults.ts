import type { ApiVideoModel } from '../../../api/workflow'
import type { FlowNode, VideoParams } from './types'
import { H3_PROTOCOL } from './videoModels'
import { videoModes } from './videoModes'
import { isCanvasVideoModel } from './videoExecutionAdapters'

export function fillVideoDefaults(params: VideoParams, model?: ApiVideoModel): VideoParams {
  if (isCanvasVideoModel(model)) return { ...params, mode: params.mode || 'text', durationSec: params.durationSec || 5, aspectRatio: params.aspectRatio || '16:9' }
  if (model?.protocol === 'yihong-seedance' || model?.protocol === 'miaowu-seedance') {
    const mode = params.mode || 'text'
    const capability = videoModes(model).find(item => item.id === mode)
    return {...params, mode, durationSec:params.durationSec || capability?.durationDefault, resolution:params.resolution || capability?.resolutions[0], aspectRatio:params.aspectRatio || capability?.aspectRatios?.[0]}
  }
  if (model?.protocol === 'seedance-video-tasks') { const capability=videoModes(model).find(m=>m.id===(params.mode || 'text')); return {...params, mode:params.mode || 'text', durationSec:params.durationSec || 5, resolution:params.resolution || '720p', aspectRatio:params.aspectRatio || capability?.aspectRatios?.[0] || '16:9'} }
  if (model?.protocol !== H3_PROTOCOL) return params
  const modes = videoModes(model)
  const mode = params.mode || (modes.some(item => item.id === 'omni') ? 'omni' : model.defaultMode === 'frames' ? 'frames' : 'text')
  const capability = modes.find(item => item.id === mode)
  return {
    ...params, mode,
    durationSec: params.durationSec || Math.min(5, capability?.durationMax ?? 5),
    aspectRatio: params.aspectRatio || '16:9',
    resolution: params.resolution || (capability?.resolutions.includes('768p') ? '768p' : capability?.resolutions[0] || '768p'),
  }
}

// 只为空模型选择现有 H3；失效/历史模型引用不能静默换绑。
export function videoNodeDefaults(node: FlowNode, models: ApiVideoModel[]): Pick<FlowNode, 'model' | 'video'> {
  const ready = models.filter(item => item.protocol === H3_PROTOCOL && item.ready !== false)
  const model = node.model ? models.find(item => item.ref === node.model) : ready.find(item => item.source === 'platform') || ready[0]
  return { model: node.model || model?.ref || '', video: model ? fillVideoDefaults(node.video ?? {}, model) : node.video }
}
