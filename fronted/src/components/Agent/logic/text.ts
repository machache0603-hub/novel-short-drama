// 助手回答的轻量排版：段落、列表、标题、代码块、加粗、行内代码和使用文档链接。
// 只把站内使用文档链接（#/docs?...）渲染成链接，其他 Markdown 链接保持纯文本。

export interface AgentInline { text: string; href?: string; bold?: boolean; code?: boolean }
export type AgentBlock =
  | { type: 'p'; lines: AgentInline[][] }
  | { type: 'h'; inline: AgentInline[] }
  | { type: 'ul' | 'ol'; items: AgentInline[][] }
  | { type: 'code'; text: string }

const LINK = /(\[[^\]]+\]\(#\/docs\?[^\s)]+\))/g
const DOC_LINK = /^\[([^\]]+)\]\((#\/docs\?[^\s)]+)\)$/

export function agentTextParts(text: string) {
  return text.split(LINK).map(part => {
    const link = DOC_LINK.exec(part)
    return link ? { text: link[1], href: link[2] } : { text: part }
  })
}

export function agentInline(text: string): AgentInline[] {
  const out: AgentInline[] = []
  for (const part of agentTextParts(text)) {
    if (part.href) { out.push(part); continue }
    // `code` 与 **加粗** 互不嵌套；未闭合的标记按原文显示。
    for (const piece of part.text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g)) {
      if (!piece) continue
      if (/^`[^`\n]+`$/.test(piece)) out.push({ text: piece.slice(1, -1), code: true })
      else if (/^\*\*[^*\n]+\*\*$/.test(piece)) out.push({ text: piece.slice(2, -2), bold: true })
      else out.push({ text: piece })
    }
  }
  return out
}

export function agentBlocks(text: string): AgentBlock[] {
  const blocks: AgentBlock[] = []
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  let paragraph: AgentInline[][] = []
  let list: { type: 'ul' | 'ol'; items: AgentInline[][] } | null = null
  const flush = () => {
    if (paragraph.length) blocks.push({ type: 'p', lines: paragraph })
    if (list) blocks.push(list)
    paragraph = []; list = null
  }
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    if (/^\s*```/.test(line)) {
      flush()
      const code: string[] = []
      while (++index < lines.length && !/^\s*```/.test(lines[index])) code.push(lines[index])
      blocks.push({ type: 'code', text: code.join('\n') })
      continue
    }
    if (!line.trim()) { flush(); continue }
    const heading = /^\s{0,3}#{1,4}\s+(.+)$/.exec(line)
    if (heading) { flush(); blocks.push({ type: 'h', inline: agentInline(heading[1]) }); continue }
    const bullet = /^\s*[-*•]\s+(.+)$/.exec(line), ordered = /^\s*\d+(?:[.)]\s+|、\s*)(.+)$/.exec(line)
    const item = bullet ?? ordered
    if (item) {
      const type = bullet ? 'ul' : 'ol'
      if (paragraph.length || (list && list.type !== type)) flush()
      list ??= { type, items: [] }
      list.items.push(agentInline(item[1]))
      continue
    }
    // 列表项后的缩进续行并入上一项。
    if (list && /^\s{2,}\S/.test(line)) { list.items[list.items.length - 1].push({ text: `\n${line.trim()}` }); continue }
    if (list) flush()
    paragraph.push(agentInline(line))
  }
  flush()
  return blocks
}
