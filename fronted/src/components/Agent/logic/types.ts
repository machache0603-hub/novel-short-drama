import type { AgentCall, AgentThread } from '../../../api/agent'
// nodeIds：预览涉及的已有任务（不含新建），用于悬停高亮和“在画布上定位”。
export interface AgentPreview { lines: string[]; destructiveCount: number; nodeIds?: string[]; apply: (confirmedLargeDelete: boolean) => Promise<{ undoId: string }>; undo: (id: string) => void }
export interface AgentScreenRect { left: number; top: number; right: number; bottom: number }
export interface AgentRegistration {
  page: string
  scope: string
  canvasId: string
  label: string
  readOnlyReason: string
  /** 当前编辑器和结果面板的标识，用于更新悬浮按钮观察的面板。 */
  launcherPanelKey?: string
  summarize: () => unknown
  execute: (call: AgentCall) => Promise<Record<string, unknown> | AgentPreview>
  mentions?: () => { id: string; title: string }[]
  /** 当前选中的任务数，用于空对话示例。 */
  selectionCount?: number
  /** 只改视图：把这些任务移入视野，不改选中和画布内容；avoid 为助手面板的屏幕位置，任务放到未被它遮住的区域。 */
  locate?: (ids: string[], avoid?: AgentScreenRect) => void
  /** 只改视图：描边这些任务，null 清除。 */
  highlight?: (ids: string[] | null) => void
  /** 切换到指定画布（打开其他画布的对话时使用）；只读或示例页面不提供。 */
  openCanvas?: (id: string) => void
  /** 账户退出等离开操作先走页面现有保存保护。 */
  requestLeave?: (action: () => void) => void
}
// failed：工具未执行或修改未应用，failure 为原因（同时回给模型）。
export interface ToolCard { call: AgentCall; runId: string; status: 'running' | 'preview' | 'applied' | 'cancelled' | 'done' | 'undone' | 'expired' | 'failed'; preview?: AgentPreview; undoId?: string; secondConfirm?: boolean; result?: string; failure?: string }
export function toolLabel(name:string){return ({'docs.search':'查找使用文档','canvas.summary':'读取画布摘要','canvas.find_nodes':'搜索画布任务','canvas.read_nodes':'读取指定任务','canvas.node_status':'核对任务状态','canvas.apply_commands':'预览画布修改'} as Record<string,string>)[name]??'执行工具'}
export function isPreview(value: Record<string, unknown> | AgentPreview): value is AgentPreview { return 'apply' in value && typeof value.apply === 'function' }
// 空对话时的示例问题，按问答 / 操作画布模式区分。
export const EXAMPLES = ['怎么把图片连到视频任务？', '如何撤销画布上的修改？', '分析当前画布的任务结构', '哪些任务失败了，原因是什么？']
export const OPERATE_EXAMPLES = ['整理画布并定位到失败的任务', '新建三个视频任务，分别命名为镜头 1～3', '把名称含“人物”的图片任务归为一组', '把所有视频任务改为 5 秒、16:9']
/** 有选中任务时，第一条示例换成针对选中任务的说法。 */
export function agentExamples(mode: string, selectionCount: number) {
  const base = mode === 'operate' ? OPERATE_EXAMPLES : EXAMPLES
  if (selectionCount <= 0) return base
  return [mode === 'operate' ? `把选中的 ${selectionCount} 个任务整理并分组` : `分析选中的 ${selectionCount} 个任务`, ...base.slice(0, 3)]
}
/** 模型售价说明：服务器价格描述优先；我的模型不扣本站余额；旧目录只有兼容单价时标注兼容价。 */
export function modelPrice(model: import('../../../api/agent').AgentModel) { return model.priceDescription?.label ?? (model.source === 'user' ? '不扣本站余额' : model.inputPrice !== undefined && model.outputPrice !== undefined ? `输入 ¥${model.inputPrice}/M · 输出 ¥${model.outputPrice}/M（兼容价）` : '未定价') }
export function modelLabel(model: import('../../../api/agent').AgentModel) { return `${model.name}${model.capabilities.tools ? '' : ' · 仅问答'} · ${modelPrice(model)}` }

// 旧对话只有合计与 pending 标记，不能把其中无法拆分的金额认作已结算。
export function conversationCosts(thread?: Pick<AgentThread, 'costMicros' | 'pending' | 'settledMicros' | 'pendingMicros'> | null) {
  const total = Math.max(0, thread?.costMicros ?? 0)
  const pending = Math.min(total, Math.max(0, thread?.pendingMicros ?? 0))
  let settled = Math.min(total - pending, Math.max(0, thread?.settledMicros ?? 0))
  let unknown = total - pending - settled
  if (!thread?.pending) { settled += unknown; unknown = 0 }
  return { settled, pending, unknown }
}
