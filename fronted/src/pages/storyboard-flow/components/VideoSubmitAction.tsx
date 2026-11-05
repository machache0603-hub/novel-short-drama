import type { Usage } from '../../../api/wallet'
import type { useVideoSubmission } from '../logic/useVideoSubmission'
import { GenerateArrowIcon } from './MediaEditorIcons'
import TaskUsage from './TaskUsage'
import styles from '../styles/videoSubmitAction.module.css'

interface Props { state: ReturnType<typeof useVideoSubmission>; usage?: Usage; onSend: () => void }

export default function VideoSubmitAction({ state, usage, onSend }: Props) {
  return <div className={styles.actions} data-video-submit>
    <div className={styles.meta}>
      <TaskUsage usage={usage} />
    </div>
    <button className={styles.send} aria-label={state.label} aria-busy={state.submitting || undefined} disabled={state.disabled} title={state.hint} onClick={onSend}>
      {state.submitting ? <span className={styles.spinner} aria-hidden="true" /> : <GenerateArrowIcon />}
    </button>
  </div>
}
