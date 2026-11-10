import type { FlowController } from '../logic/useStoryboardFlow'
import { useAssetPickerList } from '../logic/useAssetPickerList'
import AssetPickerItem from './AssetPickerItem'
import styles from '../styles/assetPicker.module.css'
import theme from '../styles/referencePickerTheme.module.css'
import ReferencePickerIcon from './ReferencePickerIcon'

interface Props { flow: FlowController }

export default function AssetPickerList({ flow }: Props) {
  const { setMoreElement } = useAssetPickerList(flow.loadMorePicker, flow.pickerNext, flow.pickerLoadingMore, flow.pickerError)
  return <div className={`${styles.list} ${theme.scroll}`} data-picker-scroll="true">
    {flow.pickerLoading ? <div className={styles.empty} role="status"><ReferencePickerIcon name="image" /><span>加载中…</span></div> : <>
      {flow.pickerViews.length === 0 && !flow.pickerError && <div className={styles.empty}><ReferencePickerIcon name="search" /><span>没有匹配的资产</span></div>}
      {flow.pickerViews.map(item => <AssetPickerItem key={`${item.id}:${item.version}`} item={item} previews={flow.pickerPreviews} onToggle={flow.togglePickerItem} onConfirm={flow.confirmPickerItemNow} />)}
      <div className={styles.more} ref={setMoreElement}>
        {flow.pickerError ? <><span role="alert">{flow.pickerError}</span><button className={styles.btn} onClick={flow.retryPicker}>重试</button></> : flow.pickerNext ? <button className={styles.btn} disabled={flow.pickerLoadingMore} onClick={flow.loadMorePicker}>{flow.pickerLoadingMore ? '加载中…' : '加载更多'}</button> : flow.pickerViews.length > 0 ? <span>已显示全部 {flow.pickerTotal} 项</span> : null}
      </div>
    </>}
  </div>
}
