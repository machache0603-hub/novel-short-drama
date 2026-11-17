// 助手提示条：按来源分类，决定是否提供“继续”或“新建对话”。
// - rejected：服务器没有受理这次发送，消息没有保存（输入已放回输入框），不提供“继续”；
// - interrupted：本轮已开始但中途中断，可点击“继续”；
// - info：其他提示（加载、删除、回执等），只显示说明。
export interface AgentNotice { kind: 'rejected' | 'interrupted' | 'info'; text: string; code?: number }

/** 对话费用已到上限 / 剩余额度不足以预留下一次请求：只能新建对话继续。 */
export const LIMIT_CODES = [150006, 150013]
/** 对话属于其他画布。 */
export const CANVAS_CODE = 150014

export const isLimitCode = (code?: number) => code !== undefined && LIMIT_CODES.includes(code)

/** 取错误原文，不带 “Error:” 之类的前缀。 */
export function errorText(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) return error.message
  return typeof error === 'string' && error ? error : fallback
}

/** 回给模型的工具失败原因：合并空白，最多 300 字。 */
export function toolErrorText(error: unknown) {
  const text = errorText(error, '工具执行失败').replace(/\s+/g, ' ').trim()
  return text.length > 300 ? `${text.slice(0, 300)}…` : text
}
