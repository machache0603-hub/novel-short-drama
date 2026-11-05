import type { ReactNode } from 'react'
import { TaskCardFeedbackContext, useTaskCardFeedbackTargets } from '../logic/taskCardFeedback'

export default function TaskCardFeedbackProvider({ workflowId, children }: { workflowId: string; children: ReactNode }) {
  const targets = useTaskCardFeedbackTargets(workflowId)
  return <TaskCardFeedbackContext value={targets}>{children}</TaskCardFeedbackContext>
}
