import { useAssetPickerThumbnail } from '../logic/useAssetPickerThumbnail'
import type { PickerPreviewCache } from '../logic/assetPickerPreview'
import styles from '../styles/assetPicker.module.css'
import ReferencePickerIcon from './ReferencePickerIcon'

interface Props {
  item: { id: string; name: string; dir: string; kind: string; thumb: string; version: string; selected: boolean }
  previews: PickerPreviewCache
  onToggle: (id: string) => void
  onConfirm: (id: string) => void
}

export default function AssetPickerItem({ item, previews, onToggle, onConfirm }: Props) {
  const { setElement, src, failed, retry, onError } = useAssetPickerThumbnail(item.thumb, item.version, previews)
  return <div className={styles.itemWrap} ref={setElement}>
    <button className={styles.item} aria-label={item.name} aria-pressed={item.selected} title={item.dir ? `${item.dir}/${item.name}` : item.name} onClick={() => onToggle(item.id)} onDoubleClick={() => onConfirm(item.id)}>
      <span className={styles.preview}>
        {src ? <img className={styles.thumb} src={src} alt="" decoding="async" onError={onError} /> : <span className={styles.fileKind}><ReferencePickerIcon name={item.kind === 'video' || item.kind === 'audio' ? item.kind : item.kind === 'img' ? 'image' : 'doc'} /><span>{item.thumb ? failed ? '预览失败' : '加载预览…' : item.kind === 'video' ? '视频' : item.kind === 'audio' ? '音频' : item.kind === 'img' ? '图片' : '文档'}</span></span>}
        <span className={styles.check} aria-hidden="true">{item.selected && <ReferencePickerIcon name="check" />}</span>
      </span>
      <span className={styles.name}>{item.name}</span>
    </button>
    {failed && <button className={styles.retryThumb} onClick={retry} aria-label={`重试预览 ${item.name}`}>重试</button>}
  </div>
}
