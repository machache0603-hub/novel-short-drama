// 智能助手预览的任务描边：只写一段全局样式，不触发画布重渲染，也不改画布内容。
// 虚拟化后再挂载的任务块同样命中；概览（栅格）模式下不显示。
const STYLE_ID = 'agent-canvas-highlight'

export function highlightCanvasNodes(ids: readonly string[] | null) {
  if (typeof document === 'undefined') return
  let style = document.getElementById(STYLE_ID)
  if (!ids?.length) { style?.remove(); return }
  if (!style) {
    style = document.createElement('style')
    style.id = STYLE_ID
    document.head.append(style)
  }
  const selector = ids.slice(0, 200).map(id => `[data-node-id="${CSS.escape(id)}"]`).join(',')
  // 选中任务自带描边，高亮期间用 !important 覆盖，离开后样式整体移除。
  style.textContent = `:is(${selector}){outline:2px solid var(--amber)!important;outline-offset:6px!important;border-radius:14px;box-shadow:0 0 0 8px color-mix(in srgb,var(--amber) 16%,transparent)!important}`
}
