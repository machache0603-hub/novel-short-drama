// 输入长度：服务器按 UTF-8 字节限制单条消息（16000 字节，约 5300 个汉字）。
// 接近上限时提示还能输入多少字，超出时不能发送；按汉字 3 字节估算，所以是“约”。
export const MAX_INPUT_BYTES = 16000

export interface InputBudget { bytes: number; near: boolean; over: boolean; remain: number; excess: number }

export function inputBudget(text: string): InputBudget {
  const bytes = new TextEncoder().encode(text).length
  return { bytes, near: bytes > MAX_INPUT_BYTES * 0.8, over: bytes > MAX_INPUT_BYTES, remain: Math.max(0, Math.floor((MAX_INPUT_BYTES - bytes) / 3)), excess: Math.max(0, Math.ceil((bytes - MAX_INPUT_BYTES) / 3)) }
}

export function budgetHint(budget: InputBudget) {
  if (budget.over) return `超出长度上限约 ${budget.excess} 字，请删减后发送`
  if (budget.near) return `还可输入约 ${budget.remain} 字`
  return ''
}
