// 助手回答的 Markdown 排版：标题（1～6 级）、段落、有序 / 无序 / 任务列表（可嵌套）、引用、带语言标注的代码块、
// 表格（含对齐）、分隔线；行内支持加粗、斜体、删除线、行内代码、<br> 换行、转义字符和链接。
// 安全：全部解析为结构化数据交给 React 渲染，不拼接 HTML。只把站内使用文档链接（#/docs?...）渲染成可点击链接；
// 其他链接显示文字和地址但不可点击，图片只显示说明文字、不加载。

export interface AgentInline { text: string; href?: string; url?: string; bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean; muted?: boolean }
export type TableAlign = 'left' | 'center' | 'right' | ''
export interface AgentListItem { checked?: boolean; blocks: AgentBlock[] }
export type AgentBlock =
  | { type: 'p'; lines: AgentInline[][] }
  | { type: 'h'; level: number; inline: AgentInline[] }
  | { type: 'list'; ordered: boolean; start: number; items: AgentListItem[] }
  | { type: 'quote'; blocks: AgentBlock[] }
  | { type: 'code'; lang: string; text: string }
  | { type: 'table'; align: TableAlign[]; head: AgentInline[][]; rows: AgentInline[][][] }
  | { type: 'hr' }

type Flags = Pick<AgentInline, 'bold' | 'italic' | 'strike'>
const DOC_HREF = /^#\/docs\?\S*$/
const ESCAPABLE = /[\\`*_{}[\]()#+\-.!|~<>]/
const WORD = /[\p{L}\p{N}]/u
const EMPHASIS: [string, Flags][] = [['***', { bold: true, italic: true }], ['___', { bold: true, italic: true }], ['**', { bold: true }], ['__', { bold: true }], ['~~', { strike: true }], ['*', { italic: true }], ['_', { italic: true }]]

function flagsOf(flags: Flags): Flags {
  return { ...(flags.bold ? { bold: true } : {}), ...(flags.italic ? { italic: true } : {}), ...(flags.strike ? { strike: true } : {}) }
}
function sameFlags(part: AgentInline, flags: Flags) { return !!part.bold === !!flags.bold && !!part.italic === !!flags.italic && !!part.strike === !!flags.strike }
// 相邻的同样式纯文本合并成一段，避免逐字拆分。
function pushText(out: AgentInline[], text: string, flags: Flags) {
  if (!text) return
  const last = out.at(-1)
  if (last && !last.href && !last.url && !last.code && !last.muted && sameFlags(last, flags)) last.text += text
  else out.push({ text, ...flagsOf(flags) })
}

/** [文字](地址)：允许文字里有一层方括号；地址不能含空白，可带 "标题" 或用 <> 包住。 */
function matchLink(src: string, at: number) {
  let depth = 0, close = at
  for (; close < src.length; close++) {
    if (src[close] === '\\') { close++; continue }
    if (src[close] === '[') depth++
    else if (src[close] === ']' && --depth === 0) break
  }
  if (close >= src.length || src[close + 1] !== '(') return null
  const end = src.indexOf(')', close + 2)
  if (end === -1) return null
  const url = src.slice(close + 2, end).trim().replace(/\s+"[^"]*"$/, '').replace(/^<(.*)>$/, '$1')
  if (!url || /\s/.test(url)) return null
  return { label: src.slice(at + 1, close), url, end: end + 1 }
}

/** 强调标记：开标记后不能是空白、闭标记前不能是空白；下划线只在词边界生效（snake_case 不变斜体）。 */
function matchEmphasis(src: string, at: number) {
  for (const [mark, add] of EMPHASIS) {
    if (!src.startsWith(mark, at)) continue
    const open = at + mark.length
    if (open >= src.length || /\s/.test(src[open])) continue
    if (mark[0] === '_' && at > 0 && WORD.test(src[at - 1])) continue
    for (let close = src.indexOf(mark, open + 1); close !== -1; close = src.indexOf(mark, close + 1)) {
      const after = src[close + mark.length]
      if (/\s/.test(src[close - 1])) continue
      if (mark[0] === '_' && after && WORD.test(after)) continue
      if (mark.length === 1 && (src[close - 1] === mark || after === mark)) continue
      return { inner: src.slice(open, close), add, end: close + mark.length }
    }
  }
  return null
}

function scanInline(src: string, flags: Flags, out: AgentInline[]) {
  let buffer = '', index = 0
  const flush = () => { pushText(out, buffer, flags); buffer = '' }
  while (index < src.length) {
    const char = src[index], rest = src.slice(index)
    if (char === '\\' && index + 1 < src.length && ESCAPABLE.test(src[index + 1])) { buffer += src[index + 1]; index += 2; continue }
    const br = /^<br\s*\/?>/i.exec(rest)
    if (br) { buffer += '\n'; index += br[0].length; continue }
    if (char === '`') {
      const run = /^`+/.exec(rest)![0]
      let end = src.indexOf(run, index + run.length)
      while (end !== -1 && (src[end + run.length] === '`' || src[end - 1] === '`')) end = src.indexOf(run, end + 1)
      if (end === -1) { buffer += run; index += run.length; continue }
      flush()
      const code = src.slice(index + run.length, end)
      out.push({ text: /^ .+ $/.test(code) ? code.slice(1, -1) : code, code: true })
      index = end + run.length
      continue
    }
    if (char === '!' && src[index + 1] === '[') {
      const image = matchLink(src, index + 1)
      if (image) { flush(); out.push({ text: image.label.trim() ? `[图片：${image.label.trim()}]` : '[图片]', muted: true }); index = image.end; continue }
    }
    if (char === '[') {
      const link = matchLink(src, index)
      if (link) {
        flush()
        if (DOC_HREF.test(link.url)) out.push({ text: link.label || link.url, href: link.url })
        else {
          if (link.label.trim() !== link.url) scanInline(link.label, flags, out)
          out.push({ text: link.url, url: link.url })
        }
        index = link.end
        continue
      }
    }
    if (char === '*' || char === '_' || char === '~') {
      const emphasis = matchEmphasis(src, index)
      if (emphasis) {
        flush()
        scanInline(emphasis.inner, { bold: flags.bold || emphasis.add.bold, italic: flags.italic || emphasis.add.italic, strike: flags.strike || emphasis.add.strike }, out)
        index = emphasis.end
        continue
      }
    }
    buffer += char
    index++
  }
  flush()
}

export function agentInline(text: string): AgentInline[] {
  const out: AgentInline[] = []
  scanInline(text, {}, out)
  return out
}

const FENCE = /^(\s*)(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/
const HR = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/
const QUOTE = /^\s{0,3}>\s?(.*)$/
const TABLE_DIVIDER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/

function expandTabs(line: string) { return line.replace(/^[\t ]+/, space => space.replace(/\t/g, '    ')) }
function indentOf(line: string) { return /^ */.exec(expandTabs(line))![0].length }
function dedent(line: string, width: number) { const expanded = expandTabs(line); return expanded.slice(Math.min(width, indentOf(expanded))) }

/** 列表标记：- * + • 无序；1. 1) 1、 有序。offset 为正文起始列，续行按它去掉缩进。 */
function listMarker(line: string) {
  const expanded = expandTabs(line)
  const bullet = /^( *)([-*+•])\s+(.*)$/.exec(expanded)
  if (bullet) return { indent: bullet[1].length, ordered: false, start: 1, content: bullet[3], offset: bullet[1].length + 2 }
  const ordered = /^( *)(\d{1,9})(?:[.)]\s+|、\s*)(.*)$/.exec(expanded)
  if (ordered) return { indent: ordered[1].length, ordered: true, start: Number(ordered[2]), content: ordered[3], offset: ordered[1].length + ordered[2].length + 2 }
  return null
}

/** 按 | 拆表格行；反引号内和 \| 不拆。 */
function tableCells(line: string) {
  const cells: string[] = []
  let cell = '', code = false
  const body = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  for (let index = 0; index < body.length; index++) {
    const char = body[index]
    if (char === '\\' && body[index + 1] === '|') { cell += '|'; index++; continue }
    if (char === '`') code = !code
    if (char === '|' && !code) { cells.push(cell.trim()); cell = ''; continue }
    cell += char
  }
  cells.push(cell.trim())
  return cells
}
function isTableStart(lines: string[], index: number) { return lines[index].includes('|') && index + 1 < lines.length && lines[index + 1].includes('|') && TABLE_DIVIDER.test(lines[index + 1]) }
function startsBlock(lines: string[], index: number) {
  const line = lines[index]
  return FENCE.test(line) || HR.test(line) || HEADING.test(line) || QUOTE.test(line) || isTableStart(lines, index) || !!listMarker(line)
}

function parseList(lines: string[], start: number, first: NonNullable<ReturnType<typeof listMarker>>): [AgentBlock, number] {
  const items: AgentListItem[] = []
  let index = start
  while (index < lines.length) {
    const marker = listMarker(lines[index])
    if (!marker || marker.ordered !== first.ordered || Math.abs(marker.indent - first.indent) > 1) break
    const content = [marker.content]
    let next = index + 1
    while (next < lines.length) {
      const line = lines[next]
      if (!line.trim()) {
        // 空行之后仍比标记缩进更深的内容属于本项
        let ahead = next + 1
        while (ahead < lines.length && !lines[ahead].trim()) ahead++
        if (ahead < lines.length && indentOf(lines[ahead]) > marker.indent) { content.push(...lines.slice(next, ahead).map(() => '')); next = ahead; continue }
        break
      }
      if (indentOf(line) <= marker.indent) break
      content.push(dedent(line, marker.offset))
      next++
    }
    const task = /^\[([ xX])\]\s+(.*)$/.exec(content[0])
    if (task) content[0] = task[2]
    items.push({ ...(task ? { checked: task[1] !== ' ' } : {}), blocks: parseBlocks(content) })
    index = next
    // 项之间的空行不打断列表
    let ahead = index
    while (ahead < lines.length && !lines[ahead].trim()) ahead++
    const sibling = ahead < lines.length ? listMarker(lines[ahead]) : null
    if (ahead > index && !(sibling && sibling.ordered === first.ordered && Math.abs(sibling.indent - first.indent) <= 1)) break
    index = ahead
  }
  return [{ type: 'list', ordered: first.ordered, start: first.start, items }, index]
}

function parseBlocks(lines: string[]): AgentBlock[] {
  const blocks: AgentBlock[] = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index]
    if (!line.trim()) { index++; continue }
    const fence = FENCE.exec(line)
    if (fence) {
      // 未闭合的代码块（回答还在输出时）一直延续到末尾
      const closing = new RegExp(`^\\s*${fence[2][0] === '`' ? '`' : '~'}{${fence[2].length},}\\s*$`), code: string[] = []
      for (index++; index < lines.length && !closing.test(lines[index]); index++) code.push(dedent(lines[index], fence[1].length))
      blocks.push({ type: 'code', lang: fence[3], text: code.join('\n') })
      index++
      continue
    }
    if (HR.test(line)) { blocks.push({ type: 'hr' }); index++; continue }
    const heading = HEADING.exec(line)
    if (heading) { blocks.push({ type: 'h', level: heading[1].length, inline: agentInline(heading[2]) }); index++; continue }
    if (QUOTE.test(line)) {
      const inner: string[] = []
      for (; index < lines.length && QUOTE.test(lines[index]); index++) inner.push(QUOTE.exec(lines[index])![1])
      blocks.push({ type: 'quote', blocks: parseBlocks(inner) })
      continue
    }
    if (isTableStart(lines, index)) {
      const head = tableCells(line), align = tableCells(lines[index + 1]).map((cell): TableAlign => cell.startsWith(':') && cell.endsWith(':') ? 'center' : cell.endsWith(':') ? 'right' : cell.startsWith(':') ? 'left' : '')
      const rows: AgentInline[][][] = []
      for (index += 2; index < lines.length && lines[index].trim() && lines[index].includes('|'); index++) {
        const cells = tableCells(lines[index])
        rows.push(head.map((_, column) => agentInline(cells[column] ?? '')))
      }
      blocks.push({ type: 'table', align: head.map((_, column) => align[column] ?? ''), head: head.map(cell => agentInline(cell)), rows })
      continue
    }
    const marker = listMarker(line)
    if (marker) { const [list, next] = parseList(lines, index, marker); blocks.push(list); index = next; continue }
    const paragraph: AgentInline[][] = []
    for (; index < lines.length && lines[index].trim() && (!paragraph.length || !startsBlock(lines, index)); index++) paragraph.push(agentInline(lines[index].trim()))
    blocks.push({ type: 'p', lines: paragraph })
  }
  return blocks
}

export function agentBlocks(text: string): AgentBlock[] {
  return parseBlocks(text.replace(/\r\n?/g, '\n').split('\n'))
}
