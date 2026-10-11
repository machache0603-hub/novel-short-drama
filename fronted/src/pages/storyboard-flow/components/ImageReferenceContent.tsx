import type { NodeView } from '../logic/types'
import MediaPreview from './MediaPreview'
import { FlowIcon } from './FlowIcons'
import styles from '../styles/mediaNodeContent.module.css'

interface Props { node: NodeView; onNaturalSize: (width: number, height: number) => void }

export default function ImageReferenceContent({ node, onNaturalSize }: Props) {
  return <>
    <div className={styles.imageLabel}><FlowIcon name={node.mediaItems[0]?.kind === 'video' ? 'shot' : node.mediaItems[0]?.kind === 'audio' ? 'audio' : 'image'} /><span title={node.title}>{node.title}</span></div>
    <div className={styles.content} title={`${node.title} · 拖动连接点用作参考，右键查看素材`}>
      <div className={styles.stage}>
        {node.mediaItems[0] ? <MediaPreview media={node.mediaItems[0]} fit="contain" onNaturalSize={onNaturalSize} /> : <div className={styles.empty}><FlowIcon name="image" /></div>}
      </div>
    </div>
  </>
}
