import type { MouseEventHandler } from 'react'
import type { VideoReference } from '../logic/videoModes'
import { useVideoReferenceStack } from '../logic/useVideoReferenceStack'
import styles from '../styles/videoReferenceStack.module.css'

interface Props {
  refs: VideoReference[]
  readOnly?: boolean
  preserveCaret: MouseEventHandler<HTMLButtonElement>
  onInsert: (index: number) => void
  onMove: (assetId: string, direction: number) => void
  onRemove: (assetId: string) => void
  onDisconnect?: (sourceNodeId: string) => void
  disconnectDisabled?: boolean
}

export default function VideoReferenceStack({ refs, readOnly, preserveCaret, onInsert, onMove, onRemove, onDisconnect, disconnectDisabled }: Props) {
  const { items } = useVideoReferenceStack(refs)
  return <div className={styles.stack} aria-label="参考图预览">
    <div className={styles.viewport} role="region" aria-label="参考图列表" tabIndex={0}>
        <div className={styles.track}>{items.map(({ ref, index, canMoveBack, canMoveForward }) => <article className={styles.card} key={ref.assetId} title={`${ref.name} · ${ref.source}`} data-reference-preview={ref.kind === 'img' ? ref.thumb : undefined} data-preview-name={ref.name}>
          <button className={styles.imagePick} onMouseDown={preserveCaret} disabled={readOnly} onClick={() => onInsert(index)} title={readOnly ? '请在上游任务编辑输入' : `插入 @${ref.name}`}><img loading="lazy" decoding="async" src={ref.thumb} alt={ref.name} draggable={false} /><span>图片{index + 1}</span></button>
          <span className={styles.fileName}>{ref.name}</span>
          {ref.own ? <><button className={styles.remove} disabled={readOnly} aria-label={`移除参考图 ${ref.name}`} title="移除参考图" onClick={() => onRemove(ref.assetId)}>×</button><div className={styles.actions}><button aria-label={`前移 ${ref.name}`} disabled={readOnly || !canMoveBack} onClick={() => onMove(ref.assetId, -1)}>←</button><button aria-label={`后移 ${ref.name}`} disabled={readOnly || !canMoveForward} onClick={() => onMove(ref.assetId, 1)}>→</button></div></> : <><span className={styles.upstream}>上游</span>{ref.sourceNodeId && onDisconnect && <button type="button" className={styles.remove} data-linked="true" disabled={readOnly || disconnectDisabled} aria-label={`断开连线 ${ref.name}`} title="断开与当前任务的连线" onClick={() => onDisconnect(ref.sourceNodeId!)}>×</button>}</>}
        </article>)}</div>
    </div>
  </div>
}
