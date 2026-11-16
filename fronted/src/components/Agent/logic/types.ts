import type { AgentCall } from '../../../api/agent'
export interface AgentPreview { lines: string[]; destructiveCount: number; apply: (confirmedLargeDelete: boolean) => Promise<{ undoId: string }>; undo: (id: string) => void }
export interface AgentRegistration {
  page: string
  scope: string
  canvasId: string
  label: string
  readOnlyReason: string
  raised?: boolean
  summarize: () => unknown
  execute: (call: AgentCall) => Promise<Record<string, unknown> | AgentPreview>
  mentions?: () => { id: string; title: string }[]
}
export interface ToolCard { call: AgentCall; runId: string; status: 'running' | 'preview' | 'applied' | 'cancelled' | 'done' | 'undone' | 'expired'; preview?: AgentPreview; undoId?: string; secondConfirm?: boolean }
export function toolLabel(name:string){return ({'docs.search':'查找使用文档','canvas.summary':'读取画布摘要','canvas.find_nodes':'搜索画布任务','canvas.read_nodes':'读取指定任务','canvas.node_status':'核对任务状态','canvas.apply_commands':'预览画布修改'} as Record<string,string>)[name]??'执行工具'}
export function isPreview(value: Record<string, unknown> | AgentPreview): value is AgentPreview { return 'apply' in value && typeof value.apply === 'function' }
// 空对话时的示例问题，按问答 / 操作画布模式区分。
export const EXAMPLES = ['怎么把图片连到视频任务？', '如何撤销画布上的修改？', '分析当前画布的任务结构', '哪些任务失败了，原因是什么？']
export const OPERATE_EXAMPLES = ['把选中的任务整理并分组', '整理画布并定位到失败的任务', '新建三个视频任务，分别命名为镜头 1～3', '把选中的图片连到当前视频任务']
export function modelLabel(model: import('../../../api/agent').AgentModel) { return `${model.name}${model.capabilities.tools ? '' : ' · 仅问答'}${model.source === 'user' ? ' · 自建免费' : ` · 输入 ¥${model.inputPrice || '未定价'}/M · 输出 ¥${model.outputPrice || '未定价'}/M`}` }
