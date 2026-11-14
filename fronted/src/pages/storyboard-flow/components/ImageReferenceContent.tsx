import CanvasVideoPlayer from './CanvasVideoPlayer'
import type { NodeView } from '../logic/types'
import MediaPreview from './MediaPreview'
import { FlowIcon } from './FlowIcons'
import styles from '../styles/mediaNodeContent.module.css'

interface Props { node: NodeView; overview?: boolean; onNaturalSize: (width: number, height: number) => void }

export default function ImageReferenceContent({ node, overview = false, onNaturalSize }: Props) {
  return <>
    <div className={styles.content} title={`${node.title} · 拖动连接点用作参考，右键查看素材`}>
      <div className={styles.stage}>
        {node.mediaItems[0]?.kind === 'video' && !overview ? <CanvasVideoPlayer key={node.mediaItems[0].url} media={node.mediaItems[0]} canvasBox={node} /> : node.mediaItems[0] ? <MediaPreview key={node.mediaItems[0].url} media={node.mediaItems[0]} canvasPreview canvasBox={node} canvasOverview={overview} fit="contain" onNaturalSize={onNaturalSize} /> : <div className={styles.empty}><FlowIcon name="image" /></div>}
      </div>
    </div>
  </>
}
