import catalog from '../../../backend/internal/pkg/publicerr/image_notices.json'

export type ImageErrorCode = keyof typeof catalog.notices
type Notice = { label: string; message: string; tone?: 'status' | 'paused'; doc?: string }
const notices: Record<string, Notice> = catalog.notices as Record<string, Notice>
const rules = catalog.rules.map(rule => ({ code: rule.code as ImageErrorCode, pattern: new RegExp(rule.pattern), required: rule.requiresPattern ? new RegExp(rule.requiresPattern) : undefined }))
const apiCodes: Record<string, string> = catalog.apiCodes
const docs: Record<string, string> = catalog.docs
const messageCodes = new Map(Object.entries(notices).map(([code, notice]) => [notice.message, code as ImageErrorCode]))
export const imageErrorCodes = Object.keys(notices) as ImageErrorCode[]

export function isImageErrorCode(value: unknown): value is ImageErrorCode {
  return typeof value === 'string' && Object.hasOwn(notices, value)
}

export function imageErrorCode(raw?: string, code?: unknown, businessCode?: number): ImageErrorCode | undefined {
  if (isImageErrorCode(code)) return code
  const local = businessCode != null ? apiCodes[businessCode] : undefined
  if (isImageErrorCode(local)) return local
  if (!raw) return undefined
  const exact = messageCodes.get(raw) ?? [...messageCodes].find(([message]) => raw.includes(message))?.[1]
  if (exact) return exact
  const text = raw.toLowerCase()
  // The adapter's failed-task prefix is required for no-image diagnostics;
  // local parsing errors and empty successful results cannot establish failure.
  return rules.find(rule => rule.pattern.test(text) && (!rule.required || rule.required.test(text)))?.code ?? 'unknown'
}

export function imageErrorMessage(code: ImageErrorCode): string { return notices[code].message }
const referenceLimitPatterns = catalog.referenceLimitPatterns.map(pattern => new RegExp(pattern))
export function imagePublicMessage(raw: string | undefined, code: ImageErrorCode): string {
  let text = (raw ?? '').replace(/^图片生成配置不合法：/, '')
  const parts = text.split(': ')
  if (parts.length === 2 && parts[0] === parts[1]) text = parts[0]
  return referenceLimitPatterns.some(pattern => pattern.test(text)) ? text : imageErrorMessage(code)
}
export function isImageErrorMessage(raw: string): boolean { return messageCodes.has(raw) }

export function useOfficialImageHelp(url?: string): string | undefined {
  return url && Object.values(docs).includes(url) ? url : undefined
}

// Links are static official references, not a claim about the actual upstream.
// Gemini and unknown/custom model identities never inherit OpenAI guidance.
export function imageErrorNotice(code: ImageErrorCode, model = '') {
  const item = notices[code]
  const openAIImage = /^(?:route-image:|image:|managed-image:[^:]+:)(?:b\/)?gpt-image-[a-z0-9.-]+$/i.test(model)
  return {
    label: item.label, message: item.message, tone: item.tone ?? 'error' as const,
    helpUrl: openAIImage && item.doc ? docs[item.doc] : undefined,
    helpLabel: code === 'unknown' ? 'OpenAI 官方文档（通用错误说明）' : 'OpenAI 官方文档参考',
  }
}

export function imageErrorFromCause(cause: unknown): ImageErrorCode {
  const value = cause instanceof Error ? cause as Error & { code?: number; imageErrorCode?: string } : undefined
  return imageErrorCode(value?.message, value?.imageErrorCode, value?.code) ?? 'unknown'
}
