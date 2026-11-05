import type { RouteUpstream } from '../../../api/routeUpstream'
import { priceQuoteRows, referenceIdentity, referenceQuoteRows, referenceSourceLink, referenceTimeLabel } from '../../../utils/priceReferences'

export function routeUpstreamView(data: RouteUpstream | null) {
  return {
    groupName: data?.groupName ?? '',
    groupEnabled: data?.groupEnabled ?? false,
    fetchedAt: referenceTimeLabel(data?.fetchedAt),
    channels: (data?.channels ?? []).map(channel => {
      const reference = channel.upstreamReference
      return {
        ...channel,
        identity: referenceIdentity(reference),
        stateLabel: channel.status?.trim() || (!channel.providerEnabled ? '服务商已停用' : channel.blocked ? '故障停用' : channel.available ? '可参与路由' : '当前不可用'),
        siteRows: priceQuoteRows(channel.sitePrice),
        upstreamRows: referenceQuoteRows(reference),
        sourceUrl: referenceSourceLink(reference?.sourceUrl),
        sourceLabel: reference?.sourceLabel || '未提供',
        updatedAt: referenceTimeLabel(reference?.updatedAt || data?.fetchedAt),
        groupLabel: reference?.group ? `计价分组：${reference.group}` : '',
        note: reference?.note || '',
        currencyNote: reference?.currency === 'USD' ? '上游以 USD 报价，未换算人民币。' : '',
        modeMismatch: reference?.status === 'available' && !!channel.sitePrice?.mode && reference.mode !== channel.sitePrice.mode,
        removed: reference?.status === 'removed',
      }
    }),
  }
}
