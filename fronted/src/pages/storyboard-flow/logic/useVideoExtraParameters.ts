import type { FlowController } from './useStoryboardFlow'
import type { NodeView } from './types'

export function useVideoExtraParameters(flow: FlowController, node: NodeView) {
  return {
    audio: node.video.generateAudio == null ? '' : String(node.video.generateAudio),
    camera: node.video.cameraMovement || '',
    changeAudio: (value: string) => flow.updateVideoParams(node.id, {generateAudio: value === '' ? null : value === 'true'}),
    changeCamera: (value: string) => flow.updateVideoParams(node.id, {cameraMovement: value}),
  }
}
