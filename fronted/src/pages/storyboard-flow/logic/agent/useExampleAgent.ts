import { executeCanvasHelp } from './canvasHelp'
import type { AgentRegistration } from '../../../../components/Agent/logic/types'
export function useExampleAgent(): AgentRegistration {
  return { page: 'storyboard-flow', scope: 'example', canvasId: '', label: '示例画布', readOnlyReason: '示例画布只支持问答，不能应用操作', summarize: () => ({ name: '示例画布' }), execute: executeCanvasHelp }
}
