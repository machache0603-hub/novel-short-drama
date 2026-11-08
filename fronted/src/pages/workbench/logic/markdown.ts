import { safeResourceUrl } from './resourceUrl'

// Markdown 与编辑器 HTML 的双向转换。
//
// 这里有意不引入 Markdown 框架：编辑器只需要稳定支持自身可编辑的结构，
// 并在打开/保存之间保持语义往返。原始 HTML 默认按文本处理，仅放行本编辑器
// 会生成的少量安全行内标签，最终结果仍会经过 content.ts 的白名单清洗。

interface MarkdownReference {
  url: string
  title: string
}

interface MarkdownContext {
  references: Map<string, MarkdownReference>
}

interface ListMarker {
  indent: number
  ordered: boolean
  contentIndent: number
  text: string
}

interface ParsedListItem {
  lines: string[]
  task: boolean
  done: boolean
}

const IMAGE_PLACEHOLDER = '<!-- mojian:image-placeholder -->'

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function escapeAttribute(value: string): string {
  return escapeHtml(value).replaceAll("'", '&#39;')
}

function isEscaped(value: string, index: number): boolean {
  let slashes = 0
  for (let cursor = index - 1; cursor >= 0 && value[cursor] === '\\'; cursor--) slashes++
  return slashes % 2 === 1
}

function findClosing(value: string, delimiter: string, from: number): number {
  let cursor = from
  while (cursor < value.length) {
    const found = value.indexOf(delimiter, cursor)
    if (found < 0) return -1
    if (!isEscaped(value, found)) return found
    cursor = found + delimiter.length
  }
  return -1
}

function referenceKey(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase()
}

function inlineTarget(value: string): { url: string; title: string } | null {
  const match = /^(?:<([^>\n]+)>|([^\s)]+))(?:\s+(?:"([^"]*)"|'([^']*)'|\(([^)]*)\)))?\s*$/.exec(value.trim())
  if (!match) return null
  return {
    url: match[1] ?? match[2] ?? '',
    title: match[3] ?? match[4] ?? match[5] ?? '',
  }
}

function findLinkEnd(value: string, open: number): number {
  let depth = 0
  for (let cursor = open; cursor < value.length; cursor++) {
    if (isEscaped(value, cursor)) continue
    if (value[cursor] === '(') depth++
    if (value[cursor] === ')') {
      depth--
      if (depth === 0) return cursor
    }
  }
  return -1
}

function renderLink(
  label: string,
  target: MarkdownReference,
  image: boolean,
  context: MarkdownContext,
): string {
  const url = safeResourceUrl(target.url, image)
  if (!url) return image ? escapeHtml(label) : parseInline(label, context)
  const title = target.title ? ` title="${escapeAttribute(target.title)}"` : ''
  if (image) {
    return `<img src="${escapeAttribute(url)}" alt="${escapeAttribute(label)}"${title} contenteditable="false">`
  }
  return `<a href="${escapeAttribute(url)}"${title}>${parseInline(label, context)}</a>`
}

function parseBracketLink(value: string, start: number, context: MarkdownContext): { html: string; end: number } | null {
  const image = value[start] === '!'
  const labelOpen = start + (image ? 1 : 0)
  if (value[labelOpen] !== '[') return null
  const labelEnd = findClosing(value, ']', labelOpen + 1)
  if (labelEnd < 0) return null
  const label = value.slice(labelOpen + 1, labelEnd)
  const next = labelEnd + 1

  if (value[next] === '(') {
    const targetEnd = findLinkEnd(value, next)
    if (targetEnd < 0) return null
    const target = inlineTarget(value.slice(next + 1, targetEnd))
    if (!target) return null
    return { html: renderLink(label, target, image, context), end: targetEnd + 1 }
  }

  if (value[next] === '[') {
    const refEnd = findClosing(value, ']', next + 1)
    if (refEnd < 0) return null
    const key = referenceKey(value.slice(next + 1, refEnd) || label)
    const target = context.references.get(key)
    if (!target) return null
    return { html: renderLink(label, target, image, context), end: refEnd + 1 }
  }

  const shortcut = context.references.get(referenceKey(label))
  if (!shortcut) return null
  return { html: renderLink(label, shortcut, image, context), end: labelEnd + 1 }
}

function parseInline(value: string, context: MarkdownContext): string {
  let html = ''
  let cursor = 0

  while (cursor < value.length) {
    const char = value[cursor]

    if (char === '\\' && cursor + 1 < value.length && /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/.test(value[cursor + 1])) {
      html += escapeHtml(value[cursor + 1])
      cursor += 2
      continue
    }

    if (char === '`') {
      let ticks = 1
      while (value[cursor + ticks] === '`') ticks++
      const delimiter = '`'.repeat(ticks)
      const end = findClosing(value, delimiter, cursor + ticks)
      if (end >= 0) {
        let code = value.slice(cursor + ticks, end).replace(/\s*\n\s*/g, ' ')
        if (/^\s[\s\S]*\s$/.test(code) && /\S/.test(code)) code = code.slice(1, -1)
        html += `<code>${escapeHtml(code)}</code>`
        cursor = end + ticks
        continue
      }
    }

    if (char === '!' || char === '[') {
      const link = parseBracketLink(value, cursor, context)
      if (link) {
        html += link.html
        cursor = link.end
        continue
      }
    }

    if (char === '<') {
      const rest = value.slice(cursor)
      const autoUrl = /^<(https?:\/\/[^ <>]+|mailto:[^ <>]+)>/i.exec(rest)
      const autoMail = /^<([\w.+-]+@[\w.-]+\.[A-Za-z]{2,})>/.exec(rest)
      const underline = /^<u>([\s\S]*?)<\/u>/i.exec(rest)
      const hardBreak = /^<br\s*\/?>/i.exec(rest)
      if (autoUrl) {
        const target = autoUrl[1]
        html += `<a href="${escapeAttribute(target)}">${escapeHtml(target.replace(/^mailto:/i, ''))}</a>`
        cursor += autoUrl[0].length
        continue
      }
      if (autoMail) {
        html += `<a href="mailto:${escapeAttribute(autoMail[1])}">${escapeHtml(autoMail[1])}</a>`
        cursor += autoMail[0].length
        continue
      }
      if (underline) {
        html += `<u>${parseInline(underline[1], context)}</u>`
        cursor += underline[0].length
        continue
      }
      if (hardBreak) {
        html += '<br>'
        cursor += hardBreak[0].length
        continue
      }
    }

    const delimiters: Array<{ marker: string; tag: string }> = [
      { marker: '**', tag: 'strong' },
      { marker: '__', tag: 'strong' },
      { marker: '~~', tag: 's' },
      { marker: '*', tag: 'em' },
      { marker: '_', tag: 'em' },
    ]
    let formatted = false
    for (const { marker, tag } of delimiters) {
      if (!value.startsWith(marker, cursor)) continue
      const before = cursor > 0 ? value[cursor - 1] : ''
      const after = value[cursor + marker.length] ?? ''
      if (!after || /\s/.test(after)) continue
      if (marker.includes('_') && /[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(after)) continue
      const end = findClosing(value, marker, cursor + marker.length)
      if (end < 0 || end === cursor + marker.length || /\s/.test(value[end - 1])) continue
      html += `<${tag}>${parseInline(value.slice(cursor + marker.length, end), context)}</${tag}>`
      cursor = end + marker.length
      formatted = true
      break
    }
    if (formatted) continue

    if (char === '\n') {
      const hardBreak = cursor > 0 && (value[cursor - 1] === '\\' || value.slice(Math.max(0, cursor - 2), cursor) === '  ')
      if (hardBreak) {
        html = html.replace(/(?:\\| {2})$/, '') + '<br>'
      } else {
        html += '\n'
      }
      cursor++
      continue
    }

    const entity = char === '&' ? /^&(?:#\d+|#x[\da-f]+|[a-z][\da-z]+);/i.exec(value.slice(cursor)) : null
    if (entity) {
      html += entity[0]
      cursor += entity[0].length
      continue
    }

    html += escapeHtml(char)
    cursor++
  }

  return html
}

function matchListMarker(line: string): ListMarker | null {
  const match = /^(\s*)([-+*]|\d+[.)])[ \t]+(.*)$/.exec(line)
  if (!match) return null
  const indent = match[1].replaceAll('\t', '    ').length
  return {
    indent,
    ordered: /^\d/.test(match[2]),
    contentIndent: indent + match[2].length + 1,
    text: match[3],
  }
}

function stripItemIndent(line: string, columns: number): string {
  let consumed = 0
  let cursor = 0
  while (cursor < line.length && consumed < columns) {
    if (line[cursor] === ' ') consumed++
    else if (line[cursor] === '\t') consumed += 4
    else break
    cursor++
  }
  return line.slice(cursor)
}

function isFence(line: string): boolean {
  return /^ {0,3}(`{3,}|~{3,})/.test(line)
}

function isHorizontalRule(line: string): boolean {
  const compact = line.trim().replace(/\s+/g, '')
  return compact.length >= 3 && (/^\*+$/.test(compact) || /^-+$/.test(compact) || /^_+$/.test(compact))
}

function isTableDelimiter(line: string): boolean {
  const cells = splitTableRow(line)
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.trim()))
}

function startsBlock(lines: string[], index: number): boolean {
  const line = lines[index] ?? ''
  const marker = matchListMarker(line)
  return isFence(line)
    || /^ {0,3}#{1,6}(?:[ \t]+|$)/.test(line)
    || /^ {0,3}>/.test(line)
    || (marker !== null && marker.indent <= 3)
    || /^ {4}\S/.test(line)
    || isHorizontalRule(line)
}

function splitTableRow(line: string): string[] {
  let value = line.trim()
  if (value.startsWith('|')) value = value.slice(1)
  if (value.endsWith('|') && !isEscaped(value, value.length - 1)) value = value.slice(0, -1)
  const cells: string[] = []
  let current = ''
  let codeTicks = 0
  for (let cursor = 0; cursor < value.length; cursor++) {
    const char = value[cursor]
    if (char === '`' && !isEscaped(value, cursor)) {
      codeTicks = codeTicks === 0 ? 1 : 0
      current += char
      continue
    }
    if (char === '|' && !isEscaped(value, cursor) && codeTicks === 0) {
      cells.push(current.trim())
      current = ''
      continue
    }
    if (char === '\\' && value[cursor + 1] === '|') {
      current += '|'
      cursor++
      continue
    }
    current += char
  }
  cells.push(current.trim())
  return cells
}

function renderTable(lines: string[], start: number, context: MarkdownContext): { html: string; next: number } {
  const headers = splitTableRow(lines[start])
  const delimiters = splitTableRow(lines[start + 1])
  const aligns = delimiters.map((cell) => {
    const value = cell.trim()
    if (value.startsWith(':') && value.endsWith(':')) return 'center'
    if (value.endsWith(':')) return 'right'
    if (value.startsWith(':')) return 'left'
    return ''
  })
  const width = Math.max(headers.length, delimiters.length)
  const cells = Array.from({ length: width }, (_, index) => {
    const align = aligns[index] ? ` data-align="${aligns[index]}"` : ''
    return `<th${align}>${parseInline(headers[index] ?? '', context)}</th>`
  }).join('')
  let body = ''
  let cursor = start + 2
  while (cursor < lines.length && lines[cursor].trim() !== '' && lines[cursor].includes('|')) {
    const row = splitTableRow(lines[cursor])
    body += '<tr>' + Array.from({ length: width }, (_, index) => {
      const align = aligns[index] ? ` data-align="${aligns[index]}"` : ''
      return `<td${align}>${parseInline(row[index] ?? '', context)}</td>`
    }).join('') + '</tr>'
    cursor++
  }
  return { html: `<table><thead><tr>${cells}</tr></thead><tbody>${body}</tbody></table>`, next: cursor }
}

function renderList(lines: string[], start: number, context: MarkdownContext): { html: string; next: number } {
  const first = matchListMarker(lines[start]) as ListMarker
  const items: ParsedListItem[] = []
  let cursor = start

  while (cursor < lines.length) {
    const marker = matchListMarker(lines[cursor])
    if (!marker || marker.indent !== first.indent || marker.ordered !== first.ordered) break
    const item: ParsedListItem = { lines: [marker.text], task: false, done: false }
    cursor++

    while (cursor < lines.length) {
      const nextMarker = matchListMarker(lines[cursor])
      if (nextMarker && nextMarker.indent === first.indent && nextMarker.ordered === first.ordered) break
      if (lines[cursor].trim() === '') {
        const afterBlank = lines[cursor + 1]
        const afterMarker = afterBlank === undefined ? null : matchListMarker(afterBlank)
        const afterIndent = afterBlank === undefined ? -1 : (afterBlank.match(/^\s*/)?.[0].replaceAll('\t', '    ').length ?? 0)
        if (afterBlank === undefined || (afterBlank.trim() !== '' && afterIndent <= first.indent && !afterMarker)) break
        item.lines.push('')
        cursor++
        continue
      }
      const indent = lines[cursor].match(/^\s*/)?.[0].replaceAll('\t', '    ').length ?? 0
      if (indent > first.indent) {
        item.lines.push(stripItemIndent(lines[cursor], first.contentIndent))
        cursor++
        continue
      }
      if (!startsBlock(lines, cursor)) {
        item.lines.push(lines[cursor])
        cursor++
        continue
      }
      break
    }

    const task = /^\[([ xX])\][ \t]+(.*)$/.exec(item.lines[0])
    if (task) {
      item.task = true
      item.done = task[1].toLowerCase() === 'x'
      item.lines[0] = task[2]
    }
    items.push(item)
  }

  const allTasks = !first.ordered && items.length > 0 && items.every((item) => item.task)
  const tag = first.ordered ? 'ol' : 'ul'
  const className = allTasks ? ' class="todo-list"' : ''
  const body = items.map((item) => {
    let content = renderBlocks(item.lines, context)
    content = content.replace(/^<p>([\s\S]*?)<\/p>/, '$1')
    if (content === '') content = '<br>'
    if (!item.task) return `<li>${content}</li>`
    return `<li data-done="${item.done ? '1' : '0'}"><span class="tick" contenteditable="false"></span>${content}</li>`
  }).join('')
  return { html: `<${tag}${className}>${body}</${tag}>`, next: cursor }
}

function renderBlocks(lines: string[], context: MarkdownContext): string {
  const blocks: string[] = []
  let cursor = 0

  while (cursor < lines.length) {
    if (lines[cursor].trim() === '') {
      cursor++
      continue
    }

    const line = lines[cursor]

    if (cursor === 0 && line.trim() === '---') {
      let end = cursor + 1
      while (end < lines.length && lines[end].trim() !== '---') end++
      if (end < lines.length && end > cursor + 1) {
        const yaml = lines.slice(cursor + 1, end).join('\n')
        blocks.push(`<pre data-frontmatter="true" data-language="yaml"><code>${escapeHtml(yaml)}</code></pre>`)
        cursor = end + 1
        continue
      }
    }

    if (line.trim() === IMAGE_PLACEHOLDER) {
      blocks.push('<div class="img-block" contenteditable="false">图片占位 · 等待补充图片地址</div>')
      cursor++
      continue
    }

    const fence = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)[^\n]*$/.exec(line)
    if (fence) {
      const fenceChar = fence[1][0]
      const fenceSize = fence[1].length
      let end = cursor + 1
      while (end < lines.length) {
        const closing = new RegExp(`^ {0,3}${fenceChar === '`' ? '`' : '~'}{${fenceSize},}\\s*$`)
        if (closing.test(lines[end])) break
        end++
      }
      const code = lines.slice(cursor + 1, end).join('\n')
      const language = fence[2] ? ` data-language="${escapeAttribute(fence[2])}"` : ''
      blocks.push(`<pre${language}><code>${escapeHtml(code)}</code></pre>`)
      cursor = end < lines.length ? end + 1 : end
      continue
    }

    if (/^ {4}|^\t/.test(line)) {
      const code: string[] = []
      while (cursor < lines.length && (lines[cursor].trim() === '' || /^ {4}|^\t/.test(lines[cursor]))) {
        code.push(lines[cursor].trim() === '' ? '' : stripItemIndent(lines[cursor], 4))
        cursor++
      }
      while (code.at(-1) === '') code.pop()
      blocks.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`)
      continue
    }

    const heading = /^ {0,3}(#{1,6})(?:[ \t]+(.*)|[ \t]*)$/.exec(line)
    if (heading) {
      const text = (heading[2] ?? '').replace(/[ \t]+#+[ \t]*$/, '')
      blocks.push(`<h${heading[1].length}>${parseInline(text, context)}</h${heading[1].length}>`)
      cursor++
      continue
    }

    if (cursor + 1 < lines.length && /^ {0,3}(=+|-+)[ \t]*$/.test(lines[cursor + 1]) && line.trim() !== '') {
      const level = lines[cursor + 1].trim().startsWith('=') ? 1 : 2
      blocks.push(`<h${level}>${parseInline(line.trim(), context)}</h${level}>`)
      cursor += 2
      continue
    }

    if (isHorizontalRule(line)) {
      blocks.push('<hr>')
      cursor++
      continue
    }

    if (/^ {0,3}>/.test(line)) {
      const quoted: string[] = []
      while (cursor < lines.length) {
        const match = /^ {0,3}>[ \t]?(.*)$/.exec(lines[cursor])
        if (!match) break
        quoted.push(match[1])
        cursor++
      }
      blocks.push(`<blockquote>${renderBlocks(quoted, context)}</blockquote>`)
      continue
    }

    const marker = matchListMarker(line)
    if (marker && marker.indent <= 3) {
      const list = renderList(lines, cursor, context)
      blocks.push(list.html)
      cursor = list.next
      continue
    }

    if (cursor + 1 < lines.length && line.includes('|') && isTableDelimiter(lines[cursor + 1])) {
      const table = renderTable(lines, cursor, context)
      blocks.push(table.html)
      cursor = table.next
      continue
    }

    const paragraph: string[] = [line]
    cursor++
    while (cursor < lines.length && lines[cursor].trim() !== '' && !startsBlock(lines, cursor)) {
      if (cursor + 1 < lines.length && lines[cursor].includes('|') && isTableDelimiter(lines[cursor + 1])) break
      paragraph.push(lines[cursor])
      cursor++
    }
    blocks.push(`<p>${parseInline(paragraph.join('\n'), context)}</p>`)
  }

  return blocks.join('')
}

function extractReferences(lines: string[]): { lines: string[]; context: MarkdownContext } {
  const references = new Map<string, MarkdownReference>()
  let fence: { char: string; size: number } | null = null
  const body = lines.map((line) => {
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (fenceMatch) {
      if (!fence) {
        fence = { char: fenceMatch[1][0], size: fenceMatch[1].length }
      } else if (fenceMatch[1][0] === fence.char && fenceMatch[1].length >= fence.size) {
        fence = null
      }
      return line
    }
    if (fence || /^ {4}|^\t/.test(line)) return line
    const match = /^ {0,3}\[([^\]]+)\]:[ \t]*(?:<([^>\n]+)>|(\S+))(?:[ \t]+(?:"([^"]*)"|'([^']*)'|\(([^)]*)\)))?[ \t]*$/.exec(line)
    if (!match) return line
    references.set(referenceKey(match[1]), {
      url: match[2] ?? match[3] ?? '',
      title: match[4] ?? match[5] ?? match[6] ?? '',
    })
    return ''
  })
  return { lines: body, context: { references } }
}

export function markdownToHtml(markdown: string): string {
  const normalized = markdown.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n').replaceAll('\r', '\n')
  const extracted = extractReferences(normalized.split('\n'))
  const html = renderBlocks(extracted.lines, extracted.context)
  return html || '<p><br></p>'
}

function escapeMarkdownText(value: string): string {
  return value
    .replaceAll('\u00a0', ' ')
    .replace(/([\\`*_[\]<>])/g, '\\$1')
}

function inlineCode(value: string): string {
  const runs = value.match(/`+/g) ?? []
  const fence = '`'.repeat(Math.max(1, ...runs.map((run) => run.length + 1)))
  const padded = /^\s|\s$|^`|`$/.test(value) ? ` ${value} ` : value
  return `${fence}${padded}${fence}`
}

function markdownUrl(value: string): string {
  return /[\s()]/.test(value) ? `<${value.replaceAll('>', '%3E')}>` : value
}

function serializeInlineNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return escapeMarkdownText(node.textContent ?? '')
  if (!(node instanceof HTMLElement)) return ''
  const inner = () => Array.from(node.childNodes).map(serializeInlineNode).join('')

  switch (node.tagName) {
    case 'BR':
      return '  \n'
    case 'STRONG':
    case 'B':
      return `**${inner()}**`
    case 'EM':
    case 'I':
      return `*${inner()}*`
    case 'S':
      return `~~${inner()}~~`
    case 'U':
      return `<u>${inner()}</u>`
    case 'CODE':
      return node.parentElement?.tagName === 'PRE' ? (node.textContent ?? '') : inlineCode(node.textContent ?? '')
    case 'A': {
      const href = node.getAttribute('href') ?? ''
      if (!href) return inner()
      const title = node.getAttribute('title')
      return `[${inner()}](${markdownUrl(href)}${title ? ` "${title.replaceAll('"', '\\"')}"` : ''})`
    }
    case 'IMG': {
      const src = node.getAttribute('src') ?? ''
      const alt = (node.getAttribute('alt') ?? '').replaceAll(']', '\\]')
      const title = node.getAttribute('title')
      return `![${alt}](${markdownUrl(src)}${title ? ` "${title.replaceAll('"', '\\"')}"` : ''})`
    }
    case 'P':
    case 'DIV':
      return inner() + '\n\n'
    default:
      return inner()
  }
}

function serializeInline(root: ParentNode): string {
  return Array.from(root.childNodes).map(serializeInlineNode).join('')
}

function protectBlockSyntax(value: string): string {
  return value.split('\n').map((line) => {
    let safe = line
    safe = safe.replace(/^( {0,3})(#{1,6})(?=[ \t])/, '$1\\$2')
    safe = safe.replace(/^( {0,3})(>)(?=[ \t])/, '$1\\$2')
    safe = safe.replace(/^( {0,3})([-+])(?=[ \t])/, '$1\\$2')
    safe = safe.replace(/^( {0,3})(\d+)([.)])(?=[ \t])/, '$1$2\\$3')
    if (isHorizontalRule(safe) || /^ {0,3}(=+|-+)[ \t]*$/.test(safe)) {
      const index = safe.search(/[*_-]/)
      if (index >= 0) safe = `${safe.slice(0, index)}\\${safe.slice(index)}`
    }
    return safe
  }).join('\n')
}

function directChildren(element: Element, selector: string): HTMLElement[] {
  return Array.from(element.children).filter(
    (child): child is HTMLElement => child instanceof HTMLElement && child.matches(selector),
  )
}

function serializeListItem(item: HTMLLIElement): { content: string; nested: HTMLElement[] } {
  const clone = item.cloneNode(true) as HTMLLIElement
  clone.querySelectorAll('.tick').forEach((tick) => tick.remove())
  const nested = directChildren(clone, 'ul, ol')
  nested.forEach((list) => list.remove())

  const sections: string[] = []
  let inlineNodes: Node[] = []
  const flushInline = () => {
    const value = inlineNodes.map(serializeInlineNode).join('').trim()
    if (value) sections.push(value)
    inlineNodes = []
  }
  for (const child of Array.from(clone.childNodes)) {
    if (child instanceof HTMLElement && /^(P|DIV|PRE|BLOCKQUOTE|TABLE)$/.test(child.tagName)) {
      flushInline()
      if (child.tagName === 'P' || child.tagName === 'DIV') sections.push(serializeInline(child).trim())
      else sections.push(serializeBlock(child).trim())
    } else {
      inlineNodes.push(child)
    }
  }
  flushInline()
  return { content: sections.join('\n\n'), nested }
}

function serializeList(list: HTMLElement): string {
  const ordered = list.tagName === 'OL'
  const items = directChildren(list, 'li') as HTMLLIElement[]
  return items.map((item, index) => {
    const task = item.hasAttribute('data-done') || list.classList.contains('todo-list')
    const marker = task ? `- [${item.dataset.done === '1' ? 'x' : ' '}]` : ordered ? `${index + 1}.` : '-'
    const { content, nested } = serializeListItem(item)
    const continuation = ' '.repeat(marker.length + 1)
    const lines = (content || ' ').split('\n')
    let result = `${marker} ${lines[0]}`
    if (lines.length > 1) result += `\n${lines.slice(1).map((line) => continuation + line).join('\n')}`
    for (const child of nested) {
      result += '\n' + serializeList(child).split('\n').map((line) => continuation + line).join('\n')
    }
    return result.trimEnd()
  }).join('\n')
}

function tableCellText(cell: Element): string {
  return serializeInline(cell).trim().replaceAll('|', '\\|').replaceAll('\n', '<br>')
}

function serializeTable(table: HTMLElement): string {
  const rows = Array.from(table.querySelectorAll('tr'))
  if (rows.length === 0) return ''
  const headerCells = Array.from(rows[0].children)
  const width = Math.max(1, ...rows.map((row) => row.children.length))
  const header = Array.from({ length: width }, (_, index) => tableCellText(headerCells[index] ?? document.createElement('th')))
  const delimiter = Array.from({ length: width }, (_, index) => {
    const align = (headerCells[index] as HTMLElement | undefined)?.dataset.align
    if (align === 'center') return ':---:'
    if (align === 'right') return '---:'
    if (align === 'left') return ':---'
    return '---'
  })
  const body = rows.slice(1).map((row) => {
    const cells = Array.from(row.children)
    return `| ${Array.from({ length: width }, (_, index) => tableCellText(cells[index] ?? document.createElement('td'))).join(' | ')} |`
  })
  return [`| ${header.join(' | ')} |`, `| ${delimiter.join(' | ')} |`, ...body].join('\n')
}

function serializeBlock(element: HTMLElement): string {
  if (element.hasAttribute('data-vspacer')) return ''
  const tag = element.tagName
  if (/^H[1-6]$/.test(tag)) return `${'#'.repeat(Number(tag[1]))} ${serializeInline(element).trim()}`
  if (tag === 'P') return protectBlockSyntax(serializeInline(element).trimEnd())
  if (tag === 'DIV') {
    if (element.classList.contains('img-block')) return IMAGE_PLACEHOLDER
    return protectBlockSyntax(serializeInline(element).trimEnd())
  }
  if (tag === 'BLOCKQUOTE') {
    const body = serializeBlocks(element)
    return body.split('\n').map((line) => line ? `> ${line}` : '>').join('\n')
  }
  if (tag === 'UL' || tag === 'OL') return serializeList(element)
  if (tag === 'HR') return '---'
  if (tag === 'PRE') {
    const code = element.textContent ?? ''
    if (element.dataset.frontmatter === 'true') return `---\n${code}\n---`
    const maxTicks = Math.max(0, ...(code.match(/`+/g) ?? []).map((run) => run.length))
    const fence = '`'.repeat(Math.max(3, maxTicks + 1))
    return `${fence}${element.dataset.language ?? ''}\n${code.replace(/\n$/, '')}\n${fence}`
  }
  if (tag === 'TABLE') return serializeTable(element)
  if (tag === 'IMG') return serializeInlineNode(element)
  return protectBlockSyntax(serializeInline(element).trimEnd())
}

function serializeBlocks(root: ParentNode): string {
  const blocks: string[] = []
  for (const child of Array.from(root.childNodes)) {
    if (child instanceof HTMLElement) {
      const markdown = serializeBlock(child).trim()
      if (markdown) blocks.push(markdown)
      continue
    }
    const text = child.textContent?.trim()
    if (text) blocks.push(protectBlockSyntax(escapeMarkdownText(text)))
  }
  return blocks.join('\n\n')
}

export function htmlToMarkdown(html: string): string {
  const template = document.createElement('template')
  template.innerHTML = html
  const markdown = serializeBlocks(template.content).trim()
  return markdown ? `${markdown}\n` : ''
}
