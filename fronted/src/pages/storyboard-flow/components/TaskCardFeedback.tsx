import type { NodeView } from '../logic/types'
import { taskCardStatus, useTaskCardFeedbackSlot } from '../logic/taskCardFeedback'
import TaskCardNotice from './TaskCardNotice'
import styles from '../styles/taskCardFeedback.module.css'
import { usePausedVideoControl } from '../logic/usePausedVideoControl'

export default function TaskCardFeedback({ node, onStopVideo }: { node: NodeView; onStopVideo?: (id: string) => Promise<void> }) {
  const setTarget = useTaskCardFeedbackSlot(node.id)
  const status = taskCardStatus(node)
  const control = usePausedVideoControl(node, onStopVideo)
  return <div className={styles.slot} data-task-card-feedback data-primary={!!node.submissionFeedback} data-video-playback={node.mediaItems[0]?.kind === 'video' || undefined}>
    <div className={styles.base}>{status && <TaskCardNotice {...status} message={control.available && control.error ? control.error : status.message} actionLabel={node.statePreview && node.videoPaused ? '结束本次任务' : control.available ? control.busy ? '正在结束…' : '结束本次任务' : undefined} actionDisabled={node.statePreview || control.busy} onAction={control.stop} />}</div>
    <div className={styles.overrides} ref={setTarget} />
  </div>
}
