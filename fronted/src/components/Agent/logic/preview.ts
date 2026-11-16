import type { ToolCard } from './types'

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

export function cardStatusText(card: ToolCard) {
  if (card.status === 'expired') return '已中断，未执行的操作已作废'
  if (card.status === 'applied') return '已应用'
  if (card.status === 'cancelled') return '已取消'
  if (card.status === 'undone') return '已撤销'
  if (card.status === 'done') return '已完成'
  return card.preview ? '等待确认' : '正在读取…'
}
