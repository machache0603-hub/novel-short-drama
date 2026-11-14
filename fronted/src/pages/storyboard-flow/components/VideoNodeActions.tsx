import type { NodeView } from '../logic/types'
import type { CanvasActions } from '../logic/useNodeCard'
import { VIDEO_NODE_ACTIONS } from '../logic/videoNodeActions'
import { useVideoNodeActions } from '../logic/useVideoNodeActions'
import { stopVideoControlEvent } from '../logic/useCanvasVideoPlayer'
import VideoActionIcon from './VideoActionIcon'
import styles from '../styles/videoNodeActions.module.css'

interface Props { node: NodeView; actions: CanvasActions }

export default function VideoNodeActions({ node, actions }: Props) {
  const { setToolbarEl } = useVideoNodeActions()
  return <div ref={setToolbarEl} popover="manual" className={styles.toolbar} role="toolbar" aria-label="视频操作" onPointerDown={stopVideoControlEvent} onMouseDown={stopVideoControlEvent} onClick={stopVideoControlEvent} onDoubleClick={stopVideoControlEvent} onKeyDown={stopVideoControlEvent}>
    <div className={styles.features} data-scroll="true">
      {VIDEO_NODE_ACTIONS.map(item => <button key={item.id} type="button" disabled title={`${item.label}：尚未开放`} aria-label={`${item.label}（尚未开放）`}>
        <VideoActionIcon name={item.id} /><span>{item.label}</span>{'ai' in item && <span className={styles.sparkle}>✦</span>}{'menu' in item && <span className={styles.chevron}>⌄</span>}
      </button>)}
    </div>
    <div className={styles.actions}>
      <button type="button" className={styles.iconOnly} onClick={() => actions.onNodeImageAction(node.id, 'preview')} disabled={node.mediaItems[0]?.kind !== 'video'} aria-label="放大查看视频" title={node.mediaItems[0]?.kind === 'video' ? '放大查看视频' : '暂无可查看的视频'}><VideoActionIcon name="fullscreen" /></button>
      <button type="button" className={styles.iconOnly} onClick={() => actions.onNodeImageAction(node.id, 'download')} disabled={node.mediaItems[0]?.kind !== 'video' || actions.downloadBusy?.(node.mediaItems[0]?.assetId)} aria-label="下载视频" title={actions.downloadBusy?.(node.mediaItems[0]?.assetId) ? '正在准备下载' : node.mediaItems[0]?.kind === 'video' ? '下载原视频' : '暂无可下载的视频'}><VideoActionIcon name="download" /></button>
    </div>
  </div>
}
