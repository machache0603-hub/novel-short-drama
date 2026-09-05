// 编辑器画布交互(飞书式)的纯 DOM 辅助:块定位、光标操作与 “/” 插入菜单条目。

export interface SlashItem {
  kind: 'p' | 'h1' | 'h2' | 'h3' | 'blockquote' | 'ul' | 'ol' | 'todo' | 'hr' | 'img'
  label: string
  hint: string
  keys: string // 过滤用关键字(拼音/英文)
}

export const SLASH_ITEMS: SlashItem[] = [
  { kind: 'p', label: '正文', hint: '普通段落文本', keys: 'p text zhengwen' },
  { kind: 'h1', label: '标题 1', hint: '大标题', keys: 'h1 title biaoti' },
  { kind: 'h2', label: '标题 2', hint: '章节标题', keys: 'h2 title biaoti' },
  { kind: 'h3', label: '标题 3', hint: '小节标题', keys: 'h3 title biaoti' },
  { kind: 'blockquote', label: '引用', hint: '引述或强调一段话', keys: 'quote yinyong' },
  { kind: 'ul', label: '无序列表', hint: '圆点列表', keys: 'ul list liebiao' },
  { kind: 'ol', label: '有序列表', hint: '数字编号列表', keys: 'ol list liebiao' },
  { kind: 'todo', label: '待办', hint: '可勾选的任务项', keys: 'todo daiban' },
  { kind: 'hr', label: '分割线', hint: '水平分隔', keys: 'hr divider fengexian' },
  { kind: 'img', label: '图片', hint: '插入图片占位', keys: 'img image tupian' },
]

// filterSlashItems 按 “/” 后输入的关键字过滤菜单条目(匹配名称或关键字)。
export function filterSlashItems(filter: string): SlashItem[] {
  const q = filter.trim().toLowerCase()
  if (q === '') return SLASH_ITEMS
  return SLASH_ITEMS.filter((it) => it.label.includes(q) || it.keys.includes(q))
}

// blockOf 沿 DOM 向上找到 node 所在的编辑器顶层块元素(editor 的直接子元素)。
export function blockOf(editor: HTMLElement, node: Node): HTMLElement | null {
  let cur: Node | null = node
  while (cur && cur.parentNode !== editor) cur = cur.parentNode
  return cur instanceof HTMLElement ? cur : null
}

// blockAtY 按屏幕纵坐标找块(带少量容差):鼠标在行左侧留白/手柄区也能命中该行的块。
export function blockAtY(editor: HTMLElement, y: number): HTMLElement | null {
  for (const child of editor.children) {
    if (!(child instanceof HTMLElement)) continue
    if (child.hasAttribute('data-vspacer')) continue // 虚拟化占位条不是正文块
    const r = child.getBoundingClientRect()
    if (y >= r.top - 6 && y <= r.bottom + 6) return child
  }
  return null
}

// caretBlock 当前光标所在的顶层块元素。
export function caretBlock(editor: HTMLElement): HTMLElement | null {
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0) return null
  const node = sel.getRangeAt(0).startContainer
  if (!editor.contains(node)) return null
  return blockOf(editor, node)
}

// caretRect 当前光标(折叠选区)的屏幕矩形;取不到时返回 null。
export function caretRect(): DOMRect | null {
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0) return null
  const range = sel.getRangeAt(0).cloneRange()
  range.collapse(true)
  const rects = range.getClientRects()
  if (rects.length > 0) return rects[0]
  const el = range.startContainer
  return el instanceof HTMLElement ? el.getBoundingClientRect() : null
}

// placeCaretIn 把光标放进指定元素(定位到内容末尾)。
export function placeCaretIn(el: HTMLElement) {
  const range = document.createRange()
  range.selectNodeContents(el)
  range.collapse(false)
  const sel = window.getSelection()
  sel?.removeAllRanges()
  sel?.addRange(range)
}

// selectionRect 非折叠选区的屏幕矩形;选区无效时返回 null。
export function selectionRect(editor: HTMLElement): DOMRect | null {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null
  if (!sel.anchorNode || !editor.contains(sel.anchorNode)) return null
  const rect = sel.getRangeAt(0).getBoundingClientRect()
  return rect.width > 1 || rect.height > 1 ? rect : null
}
