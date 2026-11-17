import type { BillingRecord } from '../../../types/billing'
import { microsText } from '../../../utils/billing'

/** 只展示服务器的实际计价与授权差额，不重新算费；最终能否扣款由服务器校验。 */
export function additionalAuthorization(record: BillingRecord) {
  const s = record.settlement, original = s.quote?.authorizedMicros, actual = s.result?.totalMicros
  if (s.payer !== 'site' || s.status !== 'review' || s.reviewReason !== 'exceeds_authorization' || !record.fingerprint || original === undefined || actual === undefined || !Number.isSafeInteger(original) || !Number.isSafeInteger(actual)) return undefined
  const effective = record.effectiveAuthorizedMicros ?? original
  if (!Number.isSafeInteger(effective)) return undefined
  const extra = record.additionalRequiredMicros ?? Number(BigInt(actual) - BigInt(effective))
  if (!Number.isSafeInteger(extra) || extra <= 0) return undefined
  return { additionalMicros: extra, original: microsText(original), effective: microsText(effective), actual: microsText(actual), additional: microsText(extra) }
}
