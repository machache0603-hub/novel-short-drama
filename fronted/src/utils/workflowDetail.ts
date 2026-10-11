import type { ApiWorkflowDetail } from '../api/workflow'

// Older responses can encode empty Go slices as null. Normalize only collection
// fields; missing workflow objects must still surface as invalid responses.
export function normalizeWorkflowDetail(detail: ApiWorkflowDetail): ApiWorkflowDetail {
  return {
    ...detail,
    workflow: {
      ...detail.workflow,
      nodes: detail.workflow.nodes ?? [],
      edges: detail.workflow.edges ?? [],
      groups: detail.workflow.groups ?? [],
    },
    memory: detail.memory ?? [],
    lastRun: detail.lastRun ? {
      ...detail.lastRun,
      states: detail.lastRun.states ?? {},
      logs: detail.lastRun.logs ?? [],
      memory: detail.lastRun.memory ?? [],
    } : detail.lastRun,
  }
}
