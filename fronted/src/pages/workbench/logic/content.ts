// 文件原始内容 ↔ 编辑器 HTML 的转换,以及字数、大纲等纯计算。
import type { OutlineItem } from './types'
import { createOutlineMatcher } from './outlineRules'
import { htmlToMarkdown, markdownToHtml } from './markdown'

export function escapeHtml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

const SAFE_TAGS = new Set([
  'P', 'BR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'UL', 'OL', 'LI',
  'STRONG', 'B', 'EM', 'I', 'U', 'S', 'A', 'HR', 'DIV', 'SPAN', 'PRE', 'CODE',
  'IMG', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD',
])
const DROP_CONTENT_TAGS = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'TEMPLATE'])
const SAFE_CLASSES = new Set(['todo-list', 'tick', 'img-block'])

// 链接和图片保留 Markdown 常用的相对路径；显式协议只放行网页、邮件与图片 data URL。
// 这样既不会把 ./images/a.png 重写为当前站点绝对地址，也不会留下 javascript: 等活动协议。
function safeResourceUrl(raw: string, image = false): string | null {
  const value = raw.trim()
  if (!value || Array.from(value).some((char) => {
    const code = char.charCodeAt(0)
    return code <= 31 || code === 127
  })) return null
  if (image && /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z\d+/=\s]+$/i.test(value)) return value
  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(value)
  if (!scheme) return value
  const protocol = scheme[1].toLowerCase()
  if (protocol === 'http' || protocol === 'https') return value
  if (!image && protocol === 'mailto') return value
  return null
}

// sanitizeEditorHtml 仅保留编辑器实际支持的富文本结构，移除脚本、事件属性、样式与危险协议。
export function sanitizeEditorHtml(html: string): string {
	const template = document.createElement('template')
	template.innerHTML = html
  const root = document.createElement('div')
	root.append(template.content)
  const clean = (parent: Element) => {
    for (const el of [...parent.children]) {
      clean(el)
      if (DROP_CONTENT_TAGS.has(el.tagName)) {
        el.remove()
        continue
      }
      if (!SAFE_TAGS.has(el.tagName)) {
        el.replaceWith(...el.childNodes)
        continue
      }
      const hrefRaw = el.getAttribute('href') ?? ''
      const srcRaw = el.getAttribute('src') ?? ''
      const alt = el.getAttribute('alt') ?? ''
      const title = el.getAttribute('title') ?? ''
      const language = el.getAttribute('data-language') ?? ''
      const frontmatter = el.getAttribute('data-frontmatter')
      const align = el.getAttribute('data-align') ?? ''
      const classes = [...el.classList].filter((name) => SAFE_CLASSES.has(name))
      const done = el.getAttribute('data-done')
      const fixed = el.getAttribute('contenteditable') === 'false'
      for (const attr of [...el.attributes]) el.removeAttribute(attr.name)
      if (classes.length > 0) el.className = classes.join(' ')
      if (el.tagName === 'LI' && (done === '0' || done === '1')) el.setAttribute('data-done', done)
      if ((el.classList.contains('tick') || el.classList.contains('img-block')) && fixed) {
        el.setAttribute('contenteditable', 'false')
      }
      if (el instanceof HTMLAnchorElement) {
        const href = safeResourceUrl(hrefRaw)
        if (href) {
          el.setAttribute('href', href)
          el.rel = 'noopener noreferrer'
          if (title) el.title = title
        }
      }
      if (el instanceof HTMLImageElement) {
        const src = safeResourceUrl(srcRaw, true)
        if (!src) {
          el.replaceWith(document.createTextNode(alt))
          continue
        }
        el.setAttribute('src', src)
        if (alt) el.alt = alt
        if (title) el.title = title
        el.setAttribute('contenteditable', 'false')
      }
      if (el.tagName === 'PRE') {
        if (/^[\w.+-]{1,40}$/.test(language)) el.setAttribute('data-language', language)
        if (frontmatter === 'true') el.setAttribute('data-frontmatter', 'true')
      }
      if ((el.tagName === 'TH' || el.tagName === 'TD') && /^(left|center|right)$/.test(align)) {
        el.setAttribute('data-align', align)
      }
    }
  }
  clean(root)
  return root.innerHTML
}

// fileToHtml:Markdown 文件先解析为安全的编辑器富文本；其他富文本文件仍兼容历史 HTML。
// 非 HTML 内容按纯文本转段落(空行分段,段内换行转 <br>)。
// plain = true(代码文件,如 JSON)时逐行转块、空行不合并,与 htmlToPlainText 精确往返。
export function fileToHtml(raw: string, plain = false, markdown = false): string {
  if (plain) {
    // 兼容历史脏数据:旧版本会把编辑器 HTML(<p>…<br>…)原样存进文件。
    // 代码文件的正文不可能以 < 开头(JSON 只能是 {、[、" 等),
    // 遇到这种内容先还原成纯文本,下次保存即自动洗净。
    const text = raw.trimStart().startsWith('<') ? htmlToPlainText(raw) : raw
    return text
      .split('\n')
      .map((line) => `<p>${line ? escapeHtml(line) : '<br>'}</p>`)
      .join('')
  }
  if (markdown) {
    const markdownSource = raw.trim()
    // 兼容旧版曾误把富文本 HTML 直接写进 .md 的文件：先按安全 HTML 载入，
    // 下次保存时会自动转成真正的 Markdown 源码。
    if (/^<(?:p|h[1-6]|blockquote|ul|ol|hr|div|pre|table)\b/i.test(markdownSource)) {
      return sanitizeEditorHtml(raw)
    }
    return sanitizeEditorHtml(markdownToHtml(raw))
  }
  const trimmed = raw.trim()
  if (trimmed === '') return '<p><br></p>'
  if (trimmed.startsWith('<')) return sanitizeEditorHtml(raw)
  return trimmed
    .split(/\n{2,}/)
    .map((para) => `<p>${escapeHtml(para).replaceAll('\n', '<br>')}</p>`)
    .join('')
}

// htmlToFile:Markdown 编辑内容转回 Markdown 源码；普通富文本按 HTML 保存；
// plain = true 时还原为纯文本行,避免把 HTML 写进代码文件。
export function htmlToFile(html: string, plain = false, markdown = false): string {
  if (plain) return htmlToPlainText(html)
  const clean = sanitizeEditorHtml(html)
  return markdown ? htmlToMarkdown(clean) : clean
}

function textWithBreaks(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
  if (!(node instanceof HTMLElement)) return ''
  if (node.tagName === 'BR') return '\n'
  let s = ''
  node.childNodes.forEach((c) => {
    s += textWithBreaks(c)
  })
  return s
}

// htmlToPlainText:编辑器 HTML 还原为纯文本。顶层每个块一行,块内 <br> 转换行;
// 块尾的占位 <br>(contentEditable 空行的 <p><br></p> 写法)不额外产生一行。
// contentEditable 编辑中可能混入 &nbsp;(U+00A0),对代码文件是隐形炸弹
// (JSON.parse 不认它是空白),统一还原成普通空格。
export function htmlToPlainText(html: string): string {
	const template = document.createElement('template')
	template.innerHTML = html
  const lines: string[] = []
	template.content.childNodes.forEach((child) => {
    const text = textWithBreaks(child)
    lines.push(text.endsWith('\n') ? text.slice(0, -1) : text)
  })
  return lines.join('\n').replaceAll('\u00a0', ' ')
}

// jsonIssueOf:返回 JSON 文本的语法问题描述,合法(或全空白)时返回 null。
// V8 的报错信息带行号(line N)或偏移(position N),尽量换算成行号提示。
export function jsonIssueOf(text: string): string | null {
  if (text.trim() === '') return null
  try {
    JSON.parse(text)
    return null
  } catch (err) {
    const msg = err instanceof Error ? err.message : ''
    const line = /line (\d+)/.exec(msg)
    if (line) return `JSON 语法错误(第 ${line[1]} 行附近)`
    const pos = /position (\d+)/.exec(msg)
    if (pos) return `JSON 语法错误(第 ${text.slice(0, Number(pos[1])).split('\n').length} 行附近)`
    return 'JSON 语法错误'
  }
}

// countWords:统计非空白字符数(中文写作场景的常用口径)。
export function countWords(text: string): number {
  return text.replace(/\s+/g, '').length
}

// 大纲以顶层段落为定位单位：H1-H6 保留原有层级，
// 普通段落若以某个自定义模板开头，也作为一级大纲项。
export function extractOutline(root: HTMLElement, patterns: string[] = []): OutlineItem[] {
  const items: OutlineItem[] = []
  const matchesCustomTitle = createOutlineMatcher(patterns)
  Array.from(root.children).forEach((node, index) => {
    if (!(node instanceof HTMLElement) || node.hasAttribute('data-vspacer')) return
    const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim()
    if (!text) return
    if (/^H[1-6]$/.test(node.tagName)) {
      items.push({ level: Number(node.tagName[1]), text, index, kind: 'heading' })
      return
    }
    if (matchesCustomTitle(text)) {
      items.push({ level: 1, text, index, kind: 'custom' })
    }
  })
  return items
}
