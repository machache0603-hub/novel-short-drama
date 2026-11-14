import CanvasVideoPlayer from './CanvasVideoPlayer'
import type { NodeView } from '../logic/types'
import MediaPreview from './MediaPreview'
import DownloadBadge from './DownloadBadge'
import { FlowIcon } from './FlowIcons'
import styles from '../styles/mediaNodeContent.module.css'

interface Props { node: NodeView; overview?: boolean; previewReady?: boolean; onNaturalSize: (width: number, height: number) => void }

export default function MediaNodeContent({ node, overview = false, previewReady = false, onNaturalSize }: Props) {
  return (
    <>
    <div className={`${styles.content} ${node.role === 'video' ? styles.videoContent : ''}`} title={`${node.title} · ${node.mediaNotice || "左键编辑，右键查看及更多操作"}`}>

      <div className={styles.stage}>
        {!overview && node.role === 'image' && node.mediaItems[0]?.assetId && <DownloadBadge assetId={node.mediaItems[0].assetId} />}
        {node.mediaItems[0]?.kind === 'video' ? overview ? null : (
          <CanvasVideoPlayer key={node.mediaItems[0].url} media={node.mediaItems[0]} />
        ) : node.mediaItems[0] ? overview && !previewReady ? null : (
          <MediaPreview key={node.mediaItems[0].url} media={node.mediaItems[0]} canvasPreview canvasBox={node} canvasOverview={overview} fit={node.role === 'video' ? 'cover' : 'contain'} onNaturalSize={onNaturalSize} hideStatus={node.videoPaused || node.imageProgress != null || node.videoProgress != null && node.videoProgress < 100} retryImage={node.imageProgressAssetId === node.mediaItems[0].assetId} />
        ) : (
          <div className={styles.empty}>
            <FlowIcon name={node.role === 'video' ? 'shot' : 'image'} />
          </div>
        )}
      </div>
    </div>
    </>
  )
}
