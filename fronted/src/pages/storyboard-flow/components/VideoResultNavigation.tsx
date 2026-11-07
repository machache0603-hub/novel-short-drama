import { stopResultNavigationEvent, type VideoResultNavigation as Navigation } from '../logic/videoResultNavigation'
import styles from '../styles/videoResultNavigation.module.css'

export default function VideoResultNavigation({ history }: { history: Navigation }) {
  return <div className={styles.navigation} role="group" aria-label="视频版本切换" aria-busy={history.loading} data-video-history
    onMouseDown={stopResultNavigationEvent} onPointerDown={stopResultNavigationEvent} onClick={stopResultNavigationEvent} onDoubleClick={stopResultNavigationEvent} onContextMenu={stopResultNavigationEvent} onKeyDown={history.onKeyDown}>
    <button type="button" aria-label="上一个视频版本" title="切换到上一版本" disabled={history.disabled || history.loading || history.count < 2} onClick={history.previous}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12 4-6 6 6 6" /></svg></button>
    <span className={styles.count} role="status" aria-live="polite">{history.loading ? '切换中…' : `${history.count ? history.index + 1 : 0} / ${history.count}`}</span>
    <button type="button" aria-label="下一个视频版本" title="切换到下一版本" disabled={history.disabled || history.loading || history.count < 2} onClick={history.next}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m8 4 6 6-6 6" /></svg></button>
    {history.error && <button className={styles.retry} type="button" title={history.error} aria-label={`重试切换视频版本：${history.error}`} disabled={history.disabled || history.loading} onClick={history.retry}>重试</button>}
  </div>
}
