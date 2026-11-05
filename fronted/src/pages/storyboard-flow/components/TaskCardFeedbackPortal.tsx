import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTaskCardFeedbackTarget } from '../logic/taskCardFeedback'

export default function TaskCardFeedbackPortal({ nodeId, children }: { nodeId: string; children: ReactNode }) {
  const target = useTaskCardFeedbackTarget(nodeId)
  return target ? createPortal(children, target) : null
}
