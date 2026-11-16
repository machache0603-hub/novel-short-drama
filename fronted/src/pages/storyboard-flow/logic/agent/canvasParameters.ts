import type { ApiModel, ApiImageModel, ApiVideoModel, ApiImageConfig } from '../../../../api/workflow'
import type { FlowNode } from '../types'
import type { CanvasCommand } from './canvasCommandBus'
import { videoParameterError } from '../videoModes'
import { imageParameterView } from '../imageParameters'

export function validateCanvasParameters(node: FlowNode, command: Extract<CanvasCommand, { type: 'create_node' | 'update_node' }>, models: { text: ApiModel[]; image: ApiImageModel[]; video: ApiVideoModel[] }): string {
  if (command.params) {
    for (const [key, value] of Object.entries(command.params)) {
      if (key === 'generateAudio') { if (typeof value !== 'boolean') return '声音开关必须为布尔值' }
      else if (key === 'durationSec' || key === 'seed') { if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return '时长与种子必须为非负整数' }
      else if (typeof value !== 'string' || value.length > 128) return '模型参数格式不合法'
    }
  }
  if (node.role === 'video') {
    if (command.params && Object.hasOwn(command.params, 'quality')) return '视频任务不支持图片质量参数'
    if (command.model !== undefined || command.params) {
      const model = models.video.find(item => item.ref === node.model)
      if (!model || model.ready === false) return '请先选择可用的视频模型'
      return videoParameterError(model, node.video ?? {})
    }
  } else if (node.role === 'image') {
    if (command.params && Object.keys(command.params).some(key => !['aspectRatio','resolution','quality'].includes(key))) return '图片任务参数不支持'
    if (command.model !== undefined || command.params) {
      const model = models.image.find(item => item.ref === node.model)
      if (!model || model.ready === false) return '请先选择可用的图片模型'
      return imageParameterView(model, node.image as ApiImageConfig, 0, false).parameterError
    }
  } else if (command.model !== undefined && !models.text.some(model => model.ref === command.model)) return '文本模型不在当前可见列表中'
  return ''
}
