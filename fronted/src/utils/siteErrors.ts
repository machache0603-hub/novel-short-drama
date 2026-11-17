// Untrusted generation diagnostics are never displayed verbatim, including old
// canvas snapshots. 站点封闭文案与后端 pkg/publicerr 共用 site_messages.json（Go 常量由后端测试绑定），
// “内容检查”与图片目录 image_notices.json 的 content.message 为同一句。
import catalog from '../../../backend/internal/pkg/publicerr/site_messages.json'

export const siteErrors: Readonly<typeof catalog.messages> = catalog.messages
const messages = new Set<string>(Object.values(siteErrors))
export const walletError = catalog.wallet.insufficient
const walletReviewError = catalog.wallet.review

export function generationError(raw?: string): string {
  if (!raw) return ''
  if (messages.has(raw) || raw === walletError || raw === walletReviewError) return raw
  if (/勿重复|不要重复|受理情况|结果待核对|查询失败|下载失败|保存失败|保存视频任务|save video task output|服务重启|已中断/i.test(raw)) return siteErrors.uncertain
  // 内容拦截优先于状态码：部分上游用 403/400 返回审核拒绝。
  if (/content_policy|content_filter|safety|unsafe|nsfw|flagged|inappropriate|sensitive|moderation|审核|敏感|违规|违禁|不合规|不安全|风控|未通过内容检查/i.test(raw)) return siteErrors.content
  // 状态码只匹配独立数字，避免任务号等十六进制串里恰好含有 401/403/429。
  if (/insufficient|quota|余额|额度|unauthorized|forbidden|api key|api_key|token|密钥|鉴权|(?<![0-9a-z])40[13](?![0-9a-z])/i.test(raw)) return siteErrors.unavailable
  if (/context cancel[le]?ed|用户取消|手动停止/i.test(raw)) return siteErrors.stopped
  if (/rate limit|rate_limit|too many requests|繁忙|限流|(?<![0-9a-z])429(?![0-9a-z])/i.test(raw)) return siteErrors.busy
  if (/timeout|timed out|deadline exceeded|超时/i.test(raw)) return siteErrors.timeout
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
