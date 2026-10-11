import type { NodeView } from '../logic/types'
import MediaPreview from './MediaPreview'
import { FlowIcon } from './FlowIcons'
import styles from '../styles/mediaNodeContent.module.css'

interface Props { node: NodeView; onNaturalSize: (width: number, height: number) => void }

export default function MediaNodeContent({ node, onNaturalSize }: Props) {
  return (
    <>
      {<div className={styles.imageLabel}><FlowIcon name={node.role === 'video' ? 'shot' : 'image'} /><span title={node.title}>{node.title}</span></div>}
    <div className={`${styles.content} ${node.role === 'video' ? styles.videoContent : ''}`} title={`${node.title} · ${node.mediaNotice || "左键编辑，右键查看及更多操作"}`}>

      <div className={styles.stage}>
        {!node.imageError && (node.statusCls === 'stRunning' || node.statusCls === 'stFailed' || node.outputMime === 'image/gif') && <span className={styles.notice}>{node.mediaNotice}</span>}
        {node.mediaItems[0] ? (
          <MediaPreview key={node.mediaItems[0].url} media={node.mediaItems[0]} fit={node.role === 'video' ? 'cover' : 'contain'} onNaturalSize={onNaturalSize} />
        ) : (
          <div className={styles.empty}>
            <FlowIcon name={node.role === 'video' ? 'shot' : 'image'} />
          </div>
        )}
        {node.imageError && <div className={styles.generationError} role="alert" title={node.imageError}><strong>图片生成失败</strong><span>{node.imageError}</span><small>点击任务块检查配置后重试</small></div>}
      </div>
    </div>
    </>
  )
}
