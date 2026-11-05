import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { adminViewAPIPath } from '../../../utils/adminView'
import { createAssetPickerData } from './assetPickerData'
import { createAssetPickerPreview } from './assetPickerPreview'

export function useAssetPicker(userId?: number) {
  const scope = `${userId ?? ''}:${adminViewAPIPath('/api/assets')}`
  const { data, previews } = useMemo(() => ({ scope, data: createAssetPickerData(), previews: createAssetPickerPreview() }), [scope])
  const state = useSyncExternalStore(data.subscribe, data.snapshot)
  useEffect(() => () => { data.dispose(); previews.clear() }, [data, previews])
  return { ...state, data, previews }
}
