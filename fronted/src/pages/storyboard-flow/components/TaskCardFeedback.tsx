import type { NodeView } from '../logic/types'
import { taskCardStatus, useTaskCardFeedbackSlot } from '../logic/taskCardFeedback'
import TaskCardNotice from './TaskCardNotice'
import styles from '../styles/taskCardFeedback.module.css'

export default function TaskCardFeedback({ node }: { node: NodeView }) {
  const setTarget = useTaskCardFeedbackSlot(node.id)
  const status = taskCardStatus(node)
  return <div className={styles.slot} data-task-card-feedback data-primary={!!node.submissionFeedback}>
    <div className={styles.base}>{status && <TaskCardNotice {...status} />}</div>
    <div className={styles.overrides} ref={setTarget} />
  </div>
}
