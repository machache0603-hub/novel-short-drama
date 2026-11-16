// 页面其他入口（如画布命令窗口）打开智能助手时使用的窗口事件，不依赖助手组件内部状态。
export const AGENT_OPEN_EVENT = 'mojian-agent-open'

export function requestAgentOpen() {
  window.dispatchEvent(new CustomEvent(AGENT_OPEN_EVENT))
}
