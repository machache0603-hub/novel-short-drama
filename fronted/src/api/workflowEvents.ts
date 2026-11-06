import type { ApiRunUpdate } from './workflow'
import { adminViewAPIPath } from '../utils/adminView'
import { publicWorkflowResponse } from '../utils/workflowPublicErrors'

type RunEvents = { update: (value: ApiRunUpdate) => void; alive: () => void; error: () => void }

// Only this website's session cookie is used. No device token in URLs or JS.
export function openBrowserRunEvents(id: string, runId: string, since: number, offset: number, events: RunEvents) {
  if (typeof EventSource === 'undefined') return null
  const path = `/api/workflows/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}`
  const source = new EventSource(adminViewAPIPath(`${path}/events?since=${since}&offset=${offset}`), { withCredentials: true })
  let closed = false
  const close = () => { closed = true; source.close() }
  const fail = () => { if (!closed) { close(); events.error() } }
  source.addEventListener('open', () => { if (!closed) events.alive() })
  source.addEventListener('ping', () => { if (!closed) events.alive() })
  source.addEventListener('error', fail)
  source.addEventListener('run', event => {
    if (closed) return
    let value: ApiRunUpdate
    try {
      const data = JSON.parse((event as MessageEvent<string>).data) as ApiRunUpdate
      if (!data || data.id !== runId || !Number.isSafeInteger(data.version) || data.version < 1
        || !Number.isSafeInteger(data.logOffset) || data.logOffset < 0 || typeof data.reset !== 'boolean'
        || typeof data.status !== 'string' || !data.states || typeof data.states !== 'object'
        || Array.isArray(data.states) || !Array.isArray(data.logs)) throw new Error('invalid run event')
      value = publicWorkflowResponse(`${path}/updates`, data)
    } catch { fail(); return }
    events.alive()
    events.update(value)
  })
  return close
}
