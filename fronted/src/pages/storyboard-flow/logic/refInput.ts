// 引用式富文本输入:contentEditable 编辑器与存储文本记号的互转,以及光标处 @ 提及的检测。
// 记号:{{附件:名称}} 引用本节点附件;{{图片:节点ID:名称}} 引用其它节点(上游图片块)的图片;
// {{任务:节点ID:名称}} 引用直接文字上游任务;{{角色:名字}} 引用角色卡，{{参考图:资产ID}} 引用视频参考图。
// 引用在编辑器里渲染为原子小卡片(图片带缩略图),contenteditable=false 使其整体选中/删除;
// 存储与运行时格式保持纯文本记号不变。

export interface AttachRefMeta {
  nodeId?: string // 单图任务引用跟随当前版本，不按历史文件名绑定
  name: string
  kind: string
  thumb: string // 图片附件的缩略图地址;非图片为空串
  token?: string // 序列化回存储文本的完整记号;缺省为 {{附件:名称}}
}

const TOKEN_RE = /\{\{(附件|图片|任务|角色|参考图)[:：]\s*([^{}]+?)\s*\}\}/g

function escapeHtml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

// chipHtml 单个引用卡片的 HTML;data-token 供序列化还原,data-thumb 供悬浮放大
export function chipHtml(name: string, meta?: AttachRefMeta): string {
  const esc = escapeHtml(name)
  const thumb = meta?.thumb ? escapeHtml(meta.thumb) : ''
  const token = escapeHtml(meta?.token ?? `{{附件:${name}}}`)
  const inner = thumb
    ? `<img src="${thumb}" alt="" draggable="false">`
    : `<span class="ref-kind">${escapeHtml(meta?.kind === 'audio' ? '音频' : meta?.kind ?? 'doc')}</span>`
  return `<span class="att-ref" contenteditable="false" title="${esc}" data-name="${esc}" data-token="${token}" data-thumb="${thumb}">${inner}<span class="ref-name">${esc}</span></span>`
}

// refTextToHtml 存储文本 → 编辑器 HTML:记号渲染为卡片,其余按纯文本转义。
// {{附件:名称}} 按名称匹配 meta;{{图片:节点ID:名称}} 按完整记号匹配(meta.token)。
export function refTextToHtml(text: string, atts: AttachRefMeta[]): string {
  const byName = new Map(atts.filter((a) => !a.token).map((a) => [a.name, a]))
  const byToken = new Map(atts.filter((a) => a.token).map((a) => [normalizeToken(a.token ?? ''), a]))
  let out = ''
  let last = 0
  for (const m of text.matchAll(TOKEN_RE)) {
    out += escapeHtml(text.slice(last, m.index)).replaceAll('\n', '<br>')
    if (m[1] === '附件') {
      const name = m[2].trim()
      out += chipHtml(name, byName.get(name))
    } else {
      const nodeId = (m[1] === '图片' || m[1] === '任务') ? m[2].split(/[:：]/)[0].trim() : ''
      const meta = byToken.get(normalizeToken(m[0])) ?? (nodeId ? atts.find(item => item.nodeId === nodeId) : undefined)
      // 资产已移除时保留原始记号，不把资产 ID 冒充文件名或绑定到另一张图片。
      if (m[1] === '参考图' && !meta) {
        out += escapeHtml(m[0])
        last = m.index + m[0].length
        continue
      }
      // 找不到 meta(如上游图片/角色已被移除)时用记号里的名称渲染无缩略图卡片,保住记号不丢
      const name = meta?.name ?? (m[2].split(/[::]/).pop() ?? m[2]).trim()
      out += chipHtml(name, meta ?? { name, kind: m[1] === '角色' ? '角色' : m[1] === '任务' ? '任务' : 'img', thumb: '', token: m[0] })
    }
    last = m.index + m[0].length
  }
  out += escapeHtml(text.slice(last)).replaceAll('\n', '<br>')
  return out
}

// normalizeToken 统一记号边界的空白与中英文冒号，保留文件名内部空格。
function normalizeToken(token: string): string {
  return token.replace(TOKEN_RE, (_, kind: string, value: string) => {
    const name = kind === '图片' || kind === '任务' ? value.replace(/^([^:：]+?)\s*[:：]\s*/, '$1:') : value
    return `{{${kind}:${name.trim()}}}`
  })
}

// refHtmlToText 编辑器 DOM → 存储文本:卡片还原为 {{附件:名称}},<br>/块边界转换行
export function refHtmlToText(root: HTMLElement): string {
  let out = ''
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += node.textContent ?? ''
      return
    }
    if (!(node instanceof HTMLElement)) return
    if (node.classList.contains('att-ref')) {
      out += node.dataset.token || `{{附件:${node.dataset.name ?? ''}}}`
      return
    }
    if (node.tagName === 'BR') {
      out += '\n'
      return
    }
    const isBlock = node.tagName === 'DIV' || node.tagName === 'P'
    if (isBlock && out !== '' && !out.endsWith('\n')) out += '\n'
    node.childNodes.forEach(walk)
  }
  root.childNodes.forEach(walk)
  return out.replaceAll(' ', ' ')
}

// caretRectIn 编辑器内光标的视口矩形(空内容时回落到容器矩形)
export function caretRectIn(root: HTMLElement): { left: number; bottom: number } | null {
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0) return null
  const range = sel.getRangeAt(0)
  if (!root.contains(range.startContainer)) return null
  const rect = range.getBoundingClientRect()
  if (rect.left || rect.bottom) return { left: rect.left, bottom: rect.bottom }
  const box = root.getBoundingClientRect()
  return { left: box.left + 12, bottom: box.top + 28 }
}

export interface MentionHit {
  node: Text
  at: number // @ 在文本节点内的下标
  end: number // 光标在文本节点内的下标
  query: string
}

// mentionQueryInEditor 光标所在文本节点内向前找 @ 提及;
// 支持文件名内的空格；换行/花括号/另一个 @ 或过长时不构成提及。
export function mentionQueryInEditor(root: HTMLElement): MentionHit | null {
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return null
  const range = sel.getRangeAt(0)
  const n = range.startContainer
  if (!(n instanceof Text) || !root.contains(n)) return null
  const upto = (n.textContent ?? '').slice(0, range.startOffset)
  const at = upto.lastIndexOf('@')
  if (at < 0) return null
  const query = upto.slice(at + 1)
  if (query.length > 255 || /[\r\n{}@]/.test(query)) return null
  return { node: n, at, end: range.startOffset, query }
}

// selectMentionRange 选中「@过滤词」区间,供 insertHTML 原地替换
export function selectMentionRange(hit: MentionHit) {
  const range = document.createRange()
  range.setStart(hit.node, hit.at)
  range.setEnd(hit.node, hit.end)
  const sel = window.getSelection()
  if (!sel) return
  sel.removeAllRanges()
  sel.addRange(range)
}

// placeCaretAtEnd 把光标放到编辑器内容末尾
export function placeCaretAtEnd(root: HTMLElement) {
  const range = document.createRange()
  range.selectNodeContents(root)
  range.collapse(false)
  const sel = window.getSelection()
  if (!sel) return
  sel.removeAllRanges()
  sel.addRange(range)
}

// Browser insertHTML selection around contenteditable=false chips is inconsistent.
// An insertion marker locates the caret after this chip, even in the middle of text.
export function insertReferenceChip(root: HTMLElement, name: string, meta?: AttachRefMeta) {
  document.execCommand('insertHTML', false, chipHtml(name, meta) + '&nbsp;<span data-ref-caret></span>')
  const marker = root.querySelector('[data-ref-caret]')
  if (!marker) return
  const caret = document.createRange()
  caret.setStartBefore(marker)
  caret.collapse(true)
  marker.remove()
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(caret)
  // React may commit the menu dismissal after insertion; never undo a new user action.
  let moved = false
  const cancel = () => { moved = true }
  root.addEventListener('keydown', cancel, { once: true })
  document.addEventListener('pointerdown', cancel, { once: true, capture: true })
  requestAnimationFrame(() => {
    root.removeEventListener('keydown', cancel)
    document.removeEventListener('pointerdown', cancel, true)
    if (moved || document.activeElement !== root || !root.contains(caret.startContainer)) return
    selection?.removeAllRanges()
    selection?.addRange(caret)
  })
}
