import type { FlowController } from '../logic/useStoryboardFlow'
import type { NodeView } from '../logic/types'
import { filteredVideoAttachments, type MediaReferenceFilter } from '../logic/useVideoReferenceFilter'
import { useVideoReferences } from '../logic/useVideoReferences'
import styles from '../styles/videoFilteredReferences.module.css'
interface Props { node: NodeView; flow: FlowController; filter: MediaReferenceFilter }
export default function VideoFilteredReferences({ node, flow, filter }: Props) {
  const { mode } = useVideoReferences(node, flow)
  return <div className={styles.list}>
    {filter === 'text' && <button className={styles.add} aria-label="添加文本资料" onClick={() => flow.pickAttachFilesFor(node.id, '.txt,.md,.json,.csv')}>＋</button>}
    {filteredVideoAttachments(node.attachments, filter).map(item => <div className={styles.item} key={item.assetId}><span title={item.name}>{item.name}</span><button aria-label={`移除 ${item.name}`} onClick={() => flow.removeAttachment(node.id, item.assetId)}>×</button></div>)}
    {((filter === 'video' && !mode?.videoMax) || (filter === 'audio' && !mode?.audioMax)) && <span className={styles.note}>当前模型不支持{filter === 'video' ? '视频' : '音频'}参考</span>}
  </div>
}
