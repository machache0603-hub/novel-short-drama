// 本轮实时内容按到达顺序分段：文字 → 工具步骤 → 文字……，与本轮结束后保存的显示顺序一致，
// 不把模型在不同阶段说的几段话直接粘在一起。
export type LiveItem = { kind: 'text'; text: string } | { kind: 'call'; id: string }
export type LiveSegment = { kind: 'text'; key: string; text: string } | { kind: 'calls'; key: string; ids: string[] }

export function appendLiveText(items: readonly LiveItem[], text: string): LiveItem[] {
  if (!text) return [...items]
  const last = items.at(-1)
  return last?.kind === 'text' ? [...items.slice(0, -1), { kind: 'text', text: last.text + text }] : [...items, { kind: 'text', text }]
}

export function appendLiveCall(items: readonly LiveItem[], id: string): LiveItem[] {
  return items.some(item => item.kind === 'call' && item.id === id) ? [...items] : [...items, { kind: 'call', id }]
}

/** 相邻的工具调用合成一组步骤；文字段保持各自独立。 */
export function liveSegments(items: readonly LiveItem[]): LiveSegment[] {
  const out: LiveSegment[] = []
  items.forEach((item, index) => {
    const last = out.at(-1)
    if (item.kind === 'text') { if (item.text) out.push({ kind: 'text', key: `text-${index}`, text: item.text }); return }
    if (last?.kind === 'calls') last.ids.push(item.id)
    else out.push({ kind: 'calls', key: `calls-${index}`, ids: [item.id] })
  })
  return out
}
