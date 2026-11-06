import CanvasVideoPlayer from './CanvasVideoPlayer'
import type { NodeView } from '../logic/types'
import MediaPreview from './MediaPreview'
import { FlowIcon } from './FlowIcons'
import styles from '../styles/mediaNodeContent.module.css'

interface Props { node: NodeView; onNaturalSize: (width: number, height: number) => void }

export default function ImageReferenceContent({ node, onNaturalSize }: Props) {
  return <>
    <div className={styles.content} title={`${node.title} · 拖动连接点用作参考，右键查看素材`}>
      <div className={styles.stage}>
        {node.mediaItems[0]?.kind === 'video' ? <CanvasVideoPlayer key={node.mediaItems[0].url} media={node.mediaItems[0]} /> : node.mediaItems[0] ? <MediaPreview media={node.mediaItems[0]} canvasPreview fit="contain" onNaturalSize={onNaturalSize} /> : <div className={styles.empty}><FlowIcon name="image" /></div>}
      </div>
    </div>
  </>
}
