// 富文本命令封装。document.execCommand 虽已标记废弃,
// 但仍是 contenteditable 场景事实上的标准做法,目标浏览器均支持。
import { escapeHtml } from './content'

export type InlineCmd =
  | 'undo'
  | 'redo'
  | 'bold'
  | 'italic'
  | 'underline'
  | 'strikeThrough'
  | 'insertUnorderedList'
  | 'insertOrderedList'
  | 'insertHorizontalRule'
  | 'removeFormat'
  | 'unlink'

export type BlockTag = 'p' | 'h1' | 'h2' | 'h3' | 'blockquote'

export function execInline(cmd: InlineCmd) {
  document.execCommand(cmd, false)
}

export function execBlock(tag: BlockTag) {
  document.execCommand('formatBlock', false, `<${tag}>`)
}

export function execLink(url: string) {
  document.execCommand('createLink', false, url)
}

// execInsertLinkText:光标处没有选中文字时,直接插入一段以地址为文字的链接
export function execInsertLinkText(url: string) {
  const esc = escapeHtml(url)
  document.execCommand('insertHTML', false, `<a href="${esc}">${esc}</a>`)
}

// execClearFormat:清除行内样式与链接(removeFormat 不处理 <a>,需补一次 unlink)
export function execClearFormat() {
  document.execCommand('removeFormat', false)
  document.execCommand('unlink', false)
}

// normalizeUrl:整理用户输入的链接地址;空值或仅默认占位返回 null,无协议前缀补 https://
export function normalizeUrl(raw: string): string | null {
  const t = raw.trim()
  if (!t || t === 'https://') return null
  return /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`
}

export function execInsertTodo() {
  document.execCommand(
    'insertHTML',
    false,
    '<ul class="todo-list"><li data-done="0"><span class="tick" contenteditable="false"></span>待办事项</li></ul>',
  )
}

export function execInsertImagePlaceholder() {
  document.execCommand(
    'insertHTML',
    false,
    '<div class="img-block" contenteditable="false">图片占位 · 上传能力待接入</div><p><br></p>',
  )
}

// toggleTodoTick:若点击目标是待办勾选框则切换完成态,返回是否发生了切换。
export function toggleTodoTick(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement) || !target.classList.contains('tick')) return false
  const li = target.closest('li')
  if (!li) return false
  li.dataset.done = li.dataset.done === '1' ? '0' : '1'
  return true
}
