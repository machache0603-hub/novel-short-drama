import type { ToolCard } from './types'
import type { ToolOutcome } from './conversation'

// 把画布修改预览的文字行归类，供预览卡片按“新增 / 修改 / 删除”分色和计数。
export type PreviewKind = 'add' | 'change' | 'remove' | 'view'
export interface PreviewItem { kind: PreviewKind; title: string; detail: string }

export function previewKind(line: string): PreviewKind {
  if (/^(新建|连接|分组)/.test(line)) return 'add'
  if (/^(删除|断开)/.test(line)) return 'remove'
  if (/^(定位|选中)/.test(line)) return 'view'
  return 'change'
}

export function summarizePreview(lines: readonly string[]) {
  const items: PreviewItem[] = lines.map(line => {
    const [title, ...rest] = line.split('\n')
    return { kind: previewKind(line), title, detail: rest.join('\n') }
  })
  const count = (kind: PreviewKind) => items.filter(item => item.kind === kind).length
  return { items, counts: { add: count('add'), change: count('change'), remove: count('remove') } }
}

/** 进行中的预览卡片（可确认、撤销、定位）。 */
export interface PreviewView { card: ToolCard; status: string; summary: ReturnType<typeof summarizePreview>; targets: string[] }
/** 历史里的修改记录。undoable：仍是最近一次已应用的修改，可直接撤销。 */
export interface ChangeRecordView { callId: string; summary: ReturnType<typeof summarizePreview>; status: string; state: ToolOutcome['state'] | 'none'; undoable: boolean; failure: string }

export function cardStatusText(card: ToolCard) {
  if (card.status === 'expired') return '已中断，未执行的操作已作废'
  if (card.status === 'applied') return '已应用'
  if (card.status === 'cancelled') return '已取消'
  if (card.status === 'undone') return '已撤销'
  if (card.status === 'done') return '已完成'
  if (card.status === 'failed') return `未应用：${card.failure || '操作未完成'}`
  if (card.status === 'running' && card.preview) return '正在应用…'
  return card.preview ? '等待确认' : '正在读取…'
}

const ROLE_NAMES: Record<string, string> = { text: '文字任务', work: '文字任务', input: '输入任务', output: '输出任务', universal: '万能任务', image: '图片任务', video: '视频任务' }

/**
 * 历史对话里的画布修改记录：从保存的命令参数还原成可读的一行行说明（不再依赖当时的画布）。
 * 同组新建任务的临时编号显示为它的名称；其他编号由 titleOf 换成当前画布上的名称。
 */
export function commandLines(value: unknown, titleOf: (id: string) => string): string[] {
  if (!Array.isArray(value)) return []
  const created = new Map<string, string>()
  const name = (id: unknown) => typeof id !== 'string' ? '「任务」' : created.has(id) ? `「${created.get(id)}」` : titleOf(id)
  return value.flatMap((raw): string[] => {
    if (!raw || typeof raw !== 'object') return []
    const command = raw as Record<string, unknown>, ids = Array.isArray(command.ids) ? command.ids : []
    switch (command.type) {
      case 'create_node': {
        const title = typeof command.title === 'string' && command.title.trim() ? command.title.trim() : '未命名'
        if (typeof command.id === 'string') created.set(command.id, title)
        return [`新建${ROLE_NAMES[String(command.kind)] ?? '任务'}「${title}」`]
      }
      case 'update_node': return [`修改${name(command.id)}`]
      case 'connect': return [`连接${name(command.from)} → ${name(command.to)}`]
      case 'disconnect': return [`断开${name(command.from)} → ${name(command.to)}`]
      case 'delete_nodes': return [`删除 ${ids.length} 个任务`]
      case 'group': return [`分组「${typeof command.name === 'string' && command.name.trim() ? command.name.trim() : '新分组'}」：${ids.length} 个任务`]
      case 'arrange': return ['整理任务位置']
      case 'focus': return [`定位${name(command.id)}`]
      case 'select': return [`选中 ${ids.length} 个任务`]
    }
    return []
  })
}

/** 历史修改记录的状态：未保存回执时说明本轮在确认前已中断。 */
export function recordStatusText(outcome?: ToolOutcome) {
  if (!outcome) return '未执行（本轮已中断）'
  if (outcome.state === 'applied') return '已应用'
  if (outcome.state === 'undone') return '已撤销'
  if (outcome.state === 'cancelled') return '已取消'
  if (outcome.state === 'failed') return `未应用：${outcome.error}`
  return '已处理'
}
