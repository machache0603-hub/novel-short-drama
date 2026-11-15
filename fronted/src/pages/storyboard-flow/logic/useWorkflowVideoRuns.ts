import { useEffect, useState } from 'react'
import { fetchRun, fetchVideoRuns } from '../../../api/workflow'
import { createVideoRuns, emptyVideoRuns, type VideoRunsOptions } from './videoRunsState'
import { useStableEvent } from './useStableEvent'
import { videoTaskPaused } from './videoGenerationProgress'

export function useWorkflowVideoRuns(options: Pick<VideoRunsOptions, 'submit' | 'complete'>) {
  const [snapshot, setSnapshot] = useState(emptyVideoRuns)
  const submit = useStableEvent(options.submit), complete = useStableEvent(options.complete)
  const [controller] = useState(() => createVideoRuns({ read: fetchVideoRuns, readRun: fetchRun,
    submit, complete, change: setSnapshot, visible: () => !document.hidden }))
  useEffect(() => {
    controller.activate()
    const wake = () => controller.wake()
    document.addEventListener('visibilitychange', wake)
    return () => { document.removeEventListener('visibilitychange', wake); controller.dispose() }
  }, [controller])
  return { ...snapshot, running: [...snapshot.runs.values()].filter(run => run.status === 'running' && !videoTaskPaused(run.state, 'running')).length,
    submit: controller.submit, watch: controller.watch, reconcile: controller.reconcile,
    capture: controller.capture, wake: controller.wake, reset: controller.reset,
    get: controller.get, report: controller.report, isSubmitting: controller.submitting, isCurrent: controller.isCurrent, matches: controller.matches,
  }
}
