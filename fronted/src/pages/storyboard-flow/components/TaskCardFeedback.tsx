import type { NodeView } from '../logic/types'
import { taskCardStatus, useTaskCardFeedbackSlot } from '../logic/taskCardFeedback'
import TaskCardNotice from './TaskCardNotice'
import styles from '../styles/taskCardFeedback.module.css'
import { usePausedVideoControl } from '../logic/usePausedVideoControl'

export default function TaskCardFeedback({ node, onStopVideo, onRetryVideo }: { node: NodeView; onStopVideo?: (id: string) => Promise<void>; onRetryVideo?: (id: string, runId: string) => Promise<void> }) {
  const setTarget = useTaskCardFeedbackSlot(node.id)
  const status = taskCardStatus(node)
  const control = usePausedVideoControl(node, onStopVideo, onRetryVideo)
  return <div className={styles.slot} data-task-card-feedback data-primary={!!node.submissionFeedback} data-video-playback={node.mediaItems[0]?.kind === 'video' || undefined}>
    <div className={styles.base}>{status && <TaskCardNotice {...status} message={control.available && control.error ? control.error : status.message} actionLabel={control.actionLabel} secondaryActionLabel={control.resumeLabel} onSecondaryAction={control.resume} actionDisabled={node.statePreview || control.busy || node.videoReviewRejected && node.runDisabled} onAction={control.stop} />}</div>
    <div className={styles.overrides} ref={setTarget} />
  </div>
}
