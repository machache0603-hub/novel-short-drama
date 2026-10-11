import type { ReactNode, MouseEventHandler } from 'react'
import type { VideoReference } from '../logic/videoModes'
import styles from '../styles/composerMediaStrip.module.css'
interface Props { items: VideoReference[]; children: ReactNode; preserveCaret: MouseEventHandler<HTMLButtonElement>; onInsert: (assetId: string) => void; onRemove: (assetId: string) => void; disabled?: boolean }
export default function ComposerMediaStrip({ items, children, preserveCaret, onInsert, onRemove, disabled }: Props) {
  return <div className={styles.row} aria-label="参考素材列表">
    {items.map(item => <div className={styles.item} key={item.assetId} title={`${item.name} · ${item.own ? '已上传' : item.source}`}>
      <button className={styles.preview} disabled={disabled} onMouseDown={preserveCaret} onClick={() => onInsert(item.assetId)} aria-label={`引用${item.kind === 'img' ? '图片' : item.kind === 'video' ? '视频' : '音频'} ${item.name}`}>
        {item.kind === 'img' ? <img src={item.thumb} alt={item.name} draggable={false} /> : item.kind === 'video' ? <><video src={item.thumb} muted preload="metadata" /><span className={styles.mediaIcon}>▷</span></> : <span className={styles.audio} aria-hidden="true">♫</span>}
      </button>
      {item.own && <button className={styles.remove} aria-label={`移除素材 ${item.name}`} onClick={() => onRemove(item.assetId)}>×</button>}
    </div>)}
    {children}
  </div>
}
