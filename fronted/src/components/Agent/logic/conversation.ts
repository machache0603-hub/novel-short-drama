import type { AgentMessage } from '../../../api/agent'

// 对话区的行：把服务器保存的消息整理成便于阅读的顺序与提示。
// - 点击“继续”自动发送的固定提示显示为一行小字，不当作用户气泡；
// - 一轮失败时服务器会把未完成的回答标为中断，再追加一条中断说明。同一轮只保留最后这条说明，显示为提示条；
// - “继续”后又以同样原因失败，并入上一条提示并计数，不再一遍遍重复；
// - 没有正文也没有工具调用的助手消息不显示。

export const CONTINUE_PROMPT = '请继续上一轮未完成的问题，先核对已有结果，不重复已应用的操作。'
export const INTERRUPTED_TEXT = '本轮已中断，不会自动重发'

export type ConversationRow =
  | { kind: 'user'; key: string; message: AgentMessage }
  | { kind: 'continue'; key: string; count: number }
  | { kind: 'assistant'; key: string; message: AgentMessage; hasText: boolean; interrupted: boolean }
  | { kind: 'notice'; key: string; text: string; retries: number; meta: string }

function noticeMeta(text: string, retries: number) {
  return [retries > 0 ? `又继续 ${retries} 次，结果相同` : '', text.includes('重发') ? '' : '不会自动重发'].filter(Boolean).join(' · ')
}

/** 对话是否停在一轮中断上：只看最后一条用户或助手消息，之前中断但后来已完成的不算。 */
export function endsInterrupted(messages: readonly AgentMessage[]) {
  return messages.filter(message => message.role === 'user' || message.role === 'assistant').at(-1)?.status === 'interrupted'
}

export function conversationRows(messages: readonly AgentMessage[]): ConversationRow[] {
  const visible = messages.filter(message => message.role === 'user' || message.role === 'assistant')
  const rows: ConversationRow[] = []
  visible.forEach((message, index) => {
    if (message.role === 'user') {
      rows.push(message.content.trim() === CONTINUE_PROMPT ? { kind: 'continue', key: message.id, count: 1 } : { kind: 'user', key: message.id, message })
      return
    }
    const next = visible[index + 1], lastOfTurn = !next || next.role === 'user'
    const text = message.content.trim(), hasCalls = !!message.calls?.length, interrupted = message.status === 'interrupted'
    if (interrupted && lastOfTurn && !hasCalls) { rows.push({ kind: 'notice', key: message.id, text: text || INTERRUPTED_TEXT, retries: 0, meta: '' }); return }
    if (!text && !hasCalls) return
    rows.push({ kind: 'assistant', key: message.id, message, hasText: !!text, interrupted: interrupted && lastOfTurn })
  })
  const out: ConversationRow[] = []
  for (const row of rows) {
    const last = out.at(-1), before = out.at(-2)
    if (row.kind === 'continue' && last?.kind === 'continue') { out[out.length - 1] = { ...last, count: last.count + row.count }; continue }
    if (row.kind === 'notice' && last?.kind === 'continue' && before?.kind === 'notice' && before.text === row.text) {
      out.pop(); out[out.length - 1] = { ...before, retries: before.retries + last.count }
      continue
    }
    out.push(row)
  }
  return out.map(row => row.kind === 'notice' ? { ...row, meta: noticeMeta(row.text, row.retries) } : row)
}
