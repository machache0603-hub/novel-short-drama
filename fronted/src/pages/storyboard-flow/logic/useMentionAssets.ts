import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { listAssetPage } from '../../../api/asset'
import { adminViewAPIPath } from '../../../utils/adminView'
import { createAssetPickerData } from './assetPickerData'

// A bounded first-page preview, loaded only after the asset source is opened.
// Full directory navigation and multi-selection stay in the existing dialog.
export function useMentionAssets(scope: string, active: boolean, query: string) {
  const identity = `${scope}:${adminViewAPIPath('/api/assets')}`
  const { data } = useMemo(() => ({ identity, data: createAssetPickerData({ list: listAssetPage, tree: async () => [] }) }), [identity])
  const state = useSyncExternalStore(data.subscribe, data.snapshot)
  useEffect(() => {
    if (!active) return
    const timer = setTimeout(() => data.open('img', query), query ? 180 : 0)
    return () => { clearTimeout(timer); data.close() }
  }, [active, query, data])
  useEffect(() => () => data.dispose(), [data])
  const pending = active && (!state.open || state.q !== query || state.loading)
  return { items: pending ? [] : state.items, loading: pending, error: pending ? '' : state.error, total: state.total, retry: data.retry }
}
