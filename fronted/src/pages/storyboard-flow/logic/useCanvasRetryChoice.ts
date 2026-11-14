import { useRef, useState } from 'react'
import { getCanvasVideoRetry, type CanvasVideoRetryStatus } from '../../../api/canvasVideo'

interface Choice { workflowId: string; nodeId: string; sourceRunId: string; loading: boolean; status?: CanvasVideoRetryStatus; error?: string }

export function useCanvasRetryChoice(workflowId: string, readWorkflow: () => string, submit: (nodeId: string, sourceRunId?: string) => void) {
  const [choice, setChoice] = useState<Choice | null>(null)
  const sequence = useRef(0)
  async function open(nodeId: string, sourceRunId: string) {
    const id = readWorkflow(), request = ++sequence.current
    setChoice({ workflowId: id, nodeId, sourceRunId, loading: true })
    try {
      const status = await getCanvasVideoRetry(id, sourceRunId, AbortSignal.timeout(10000))
      if (request === sequence.current && readWorkflow() === id) setChoice({ workflowId: id, nodeId, sourceRunId, loading: false, status })
    } catch {
      if (request === sequence.current && readWorkflow() === id) setChoice({ workflowId: id, nodeId, sourceRunId, loading: false, error: '暂时无法核对原任务，请稍后重新打开。' })
    }
  }
  function close() { sequence.current++; setChoice(null) }
  function choose(retry: boolean) {
    if (!choice || choice.workflowId !== readWorkflow() || retry && (!choice.status?.available || choice.loading)) return
    const { nodeId, sourceRunId } = choice
    close()
    submit(nodeId, retry ? sourceRunId : undefined)
  }
  return { choice: choice?.workflowId === workflowId ? choice : null, open, close, retry: () => choose(true), regenerate: () => choose(false) }
}
