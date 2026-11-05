import type { FlowController } from '../logic/useStoryboardFlow'
import TaskCardFeedbackPortal from './TaskCardFeedbackPortal'
import TaskCardNotice from './TaskCardNotice'
import type { NodeView } from '../logic/types'
import { useVideoFramePicker } from '../logic/useVideoFramePicker'
import styles from '../styles/videoFramePicker.module.css'

interface Props { flow: FlowController; node: NodeView }
export default function VideoFramePicker({ flow, node }: Props) {
  const { refs, slots, swap, setFileEl, upload, onFile, select, pickAsset, error } = useVideoFramePicker(node, flow)
  return <section className={styles.frames} data-frame-mode={slots.length > 1 ? 'frames' : 'first'} aria-label={slots.length > 1 ? '首尾帧' : '首帧'} aria-busy={flow.referenceUploading}>
    <input className={styles.file} ref={setFileEl} type="file" accept="image/jpeg,image/png,image/webp" aria-label="上传首尾帧图片" onChange={onFile} />
    {slots.map((slot, index) => <div className={styles.slotGroup} key={slot.key}>
      {index > 0 && <button className={styles.swap} onClick={swap} type="button" aria-label="交换首尾帧" title="交换首尾帧" disabled={flow.referenceUploading || !slots.some(item => item.id)}>⇄</button>}
      <details className={styles.slot} data-frame-picker="true" data-close-on-action="true">
        <summary aria-label={`${slot.label}图片`} title={slot.image ? `${slot.label}：${slot.image.name}` : `添加${slot.label}图片`}>
          {slot.image ? <><img src={slot.image.thumb} alt={slot.label} /><span className={styles.badge}>{slot.label}</span></> : <span className={styles.plus}>＋</span>}
        </summary>
        <div className={styles.menu} aria-label={`选择${slot.label}`}>
          <strong>{slot.label}图片</strong>
          <button disabled={flow.referenceUploading} onClick={() => upload(slot.key)}>上传图片</button>
          <button disabled={flow.referenceUploading} onClick={() => pickAsset(slot.key)}>从资产库选择</button>
          {refs.length > 0 && <div className={styles.references}>{refs.map(ref => <button key={ref.assetId} disabled={flow.referenceUploading} aria-pressed={slot.id === ref.assetId} onClick={() => select(slot.key, ref.assetId)} title={ref.name}><img src={ref.thumb} alt="" /><span>{ref.name}</span>{slot.id === ref.assetId && <span>✓</span>}</button>)}</div>}
          {slot.id && <button disabled={flow.referenceUploading} onClick={() => select(slot.key, '')}>清除{slot.label}</button>}
        </div>
      </details>
      {slot.image?.sourceNodeId && !slot.image.own && <button type="button" className={styles.disconnect} disabled={!flow.canDisconnectReferences || node.inputReadOnly || flow.referenceUploading} aria-label={`断开连线 ${slot.image.name}`} title="断开与当前任务的连线" onClick={() => flow.disconnectReference(node.id, slot.image!.sourceNodeId!)}>×</button>}
    </div>)}
    {error && <TaskCardFeedbackPortal nodeId={node.id}><TaskCardNotice label="首尾帧处理失败" message={error} tone="error" priority={2} /></TaskCardFeedbackPortal>}
  </section>
}
