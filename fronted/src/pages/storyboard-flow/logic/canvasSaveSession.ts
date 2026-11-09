// 只保留当前画布最近一次 60023 的载荷；不抑制普通网络错误的自动重试。
export function createCanvasSaveSession(workflowId: string) {
  let rejectedPayload = ''
  return {
    workflowId,
    canSubmit(payload: string, explicit: boolean) { return explicit || rejectedPayload !== payload },
    rejected(payload: string, code?: number) { rejectedPayload = code === 60023 ? payload : '' },
    succeeded() { rejectedPayload = '' },
  }
}
