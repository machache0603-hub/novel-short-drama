// Untrusted generation diagnostics are never displayed verbatim, including old
// canvas snapshots. Keep these site messages aligned with pkg/publicerr.
export const siteErrors = {
  unavailable: '本站生成服务暂不可用，请稍后重试或联系客服。',
  parameters: '生成参数或参考素材不符合当前模型要求，请检查后重试。',
  model: '当前模型暂不可用，请重新选择模型或联系本站客服。',
  uncertain: '本站暂未确认任务结果，请稍后查看任务状态或联系客服，勿重复提交。',
  busy: '本站生成服务繁忙，请稍后重试。',
  timeout: '本站生成服务响应超时，请稍后查看任务状态或联系客服。',
  content: '本次生成未通过内容检查，请调整提示词或参考素材后重试。',
  stopped: '任务已停止。',
  failed: '本次生成未完成，请检查任务设置或联系本站客服。',
} as const
const messages = new Set<string>(Object.values(siteErrors))
export const walletError = '可用余额不足，请充值或等待当前任务结算；待核对消费请联系管理员处理'
const walletReviewError = '有已结束任务的费用待核对，暂不能提交费用未知的任务；已明确报价且可用余额足够的任务仍可提交，请联系管理员核对旧账单。'

export function generationError(raw?: string): string {
  if (!raw) return ''
  if (messages.has(raw) || raw === walletError || raw === walletReviewError) return raw
  if (/勿重复|不要重复|受理情况|结果待核对|查询失败|下载失败|保存失败|保存视频任务|save video task output|服务重启|已中断/i.test(raw)) return siteErrors.uncertain
  if (/insufficient|quota|余额|额度|401|403|unauthorized|forbidden|api key|api_key|token|密钥|鉴权/i.test(raw)) return siteErrors.unavailable
  if (/context cancel[le]?ed|用户取消|手动停止/i.test(raw)) return siteErrors.stopped
  if (/429|rate limit|rate_limit|too many requests|繁忙|限流/i.test(raw)) return siteErrors.busy
  if (/timeout|timed out|deadline exceeded|超时/i.test(raw)) return siteErrors.timeout
  if (/content_policy|content_filter|safety|sensitive|moderation|审核|敏感|违规/i.test(raw)) return siteErrors.content
  if (/invalid parameter|invalid_parameter|invalid argument|参数|参考图|参考素材|分辨率|画幅|时长|提示词/i.test(raw)) return siteErrors.parameters
  return siteErrors.failed
}

export function apiErrorMessage(code: number, message: string): string {
  switch (code) {
    case 60016: return '视频模型配置不完整，请检查必填项。'
    case 60019: return '请先为视频任务选择可用模型。'
    case 60020: case 60024: return siteErrors.parameters
    case 60027: return siteErrors.model
    case 10000: return generationError(message)
    default: return message
  }
}
