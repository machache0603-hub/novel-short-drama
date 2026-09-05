export interface PopupPosition {
  x: number
  y: number
}

export const selectionActions: { cmd: string; label: string; title: string }[] = [
  { cmd: 'bold', label: 'B', title: '加粗' },
  { cmd: 'italic', label: 'I', title: '斜体' },
  { cmd: 'underline', label: 'U', title: '下划线' },
  { cmd: 'strikeThrough', label: 'S', title: '删除线' },
  { cmd: 'h1', label: 'H1', title: '标题 1(再点取消)' },
  { cmd: 'h2', label: 'H2', title: '标题 2(再点取消)' },
  { cmd: 'blockquote', label: '❝', title: '引用(再点取消)' },
  { cmd: 'link', label: '🔗', title: '插入链接' },
  { cmd: 'clear', label: '⌫', title: '清除格式' },
]

export const blockActions: { act: string; label: string }[] = [
  { act: 'mark', label: '标记这一段' },
  { act: 'p', label: '转为正文' },
  { act: 'h1', label: '转为标题 1' },
  { act: 'h2', label: '转为标题 2' },
  { act: 'h3', label: '转为标题 3' },
  { act: 'blockquote', label: '转为引用' },
  { act: 'up', label: '上移一块' },
  { act: 'down', label: '下移一块' },
  { act: 'delete', label: '删除此块' },
]

// 直接设置单个 CSSOM 属性，既避免 React 内联 style 属性，也兼容严格 CSP。
export function placePopup(element: HTMLDivElement | null, position: PopupPosition): void {
  if (!element) return
  element.style.left = `${position.x}px`
  element.style.top = `${position.y}px`
}
