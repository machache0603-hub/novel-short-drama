import type { UpstreamCatalogOffer } from '../../../api/modelPricing'
import { priceQuote, referenceQuoteRows } from '../../../utils/priceReferences'

export function upstreamOfferView(offer: UpstreamCatalogOffer, index: number) {
 return {
  ...offer,
  key: `${offer.group ?? 'base'}:${index}`,
  rows: [
   ...referenceQuoteRows(offer.reference).map(row => ({ ...row, value: offer.unit === '张' ? row.value.replace(/ \/ 次$/, ' / 张') : row.value })),
   ...(offer.extras ?? []).map(extra => ({ label: extra.label, value: priceQuote(extra.unit === '百万 Token' ? 'per_token' : extra.unit === '次' ? 'per_request' : '', offer.reference.currency, extra.amount) })),
  ].filter(row => !!row.value),
 }
}

export type UpstreamOfferView = ReturnType<typeof upstreamOfferView>
