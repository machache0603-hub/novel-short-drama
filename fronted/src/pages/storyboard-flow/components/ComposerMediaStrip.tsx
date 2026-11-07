import type { ReactNode, MouseEventHandler } from 'react'
import type { VideoReference } from '../logic/videoModes'
import styles from '../styles/composerMediaStrip.module.css'
import { mediaPosterUrl } from '../../../utils/mediaPreview'
interface Props { items: VideoReference[]; children?: ReactNode; preserveCaret: MouseEventHandler<HTMLButtonElement>; onInsert: (assetId: string) => void; onRemove: (assetId: string) => void; onDisconnect?: (sourceNodeId: string) => void; disabled?: boolean; disconnectDisabled?: boolean }
export default function ComposerMediaStrip({ items, children, preserveCaret, onInsert, onRemove, onDisconnect, disabled, disconnectDisabled }: Props) {
  return <div className={styles.row} aria-label="参考素材列表">
    {items.map(item => <div className={styles.item} key={item.assetId} title={`${item.name} · ${item.own ? '已上传' : item.source}`} data-reference-preview={item.kind === 'img' ? item.thumb : undefined} data-preview-name={item.name}>
      <button className={styles.preview} disabled={disabled} onMouseDown={preserveCaret} onClick={() => onInsert(item.assetId)} aria-label={`引用${item.kind === 'img' ? '图片' : item.kind === 'video' ? '视频' : '音频'} ${item.name}`}>
        {item.kind === 'img' ? <img loading="lazy" decoding="async" src={item.thumb} alt={item.name} draggable={false} /> : item.kind === 'video' ? <><img src={mediaPosterUrl(item.thumb, item.assetId)} alt={item.name} loading="lazy" decoding="async" /><span className={styles.mediaIcon}>▷</span></> : <span className={styles.audio} aria-hidden="true">♫</span>}
      </button>
      {item.own ? <button type="button" className={styles.remove} disabled={disabled} aria-label={`移除素材 ${item.name}`} onClick={() => onRemove(item.assetId)}>×</button> : item.sourceNodeId && onDisconnect && <button type="button" className={styles.remove} data-linked="true" disabled={disabled || disconnectDisabled} aria-label={`断开连线 ${item.name}`} title="断开与当前任务的连线" onClick={() => onDisconnect(item.sourceNodeId!)}>×</button>}
    </div>)}
    {children}
  </div>
}
