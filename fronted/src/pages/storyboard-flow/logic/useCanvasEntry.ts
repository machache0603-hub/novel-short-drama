import { lastCanvas, rememberedCanvas } from './canvasHistory'
import { useCallback, useEffect, useRef, useState } from 'react'
import { getExampleCanvas, type PublishedExample } from '../../../api/exampleCanvas'
import { createWorkflow, listWorkflows, type ApiWfListItem } from '../../../api/workflow'
import { isAdminView } from '../../../utils/adminView'
import { DEFAULT_WORKFLOW_NAME } from './library'

export function useCanvasEntry(userId?: number) {
 const [used, setUsed] = useState(false)
 const [example, setExample] = useState<PublishedExample | null>(null)
 const [workflows, setWorkflows] = useState<ApiWfListItem[]>([])
 const [loading, setLoading] = useState(() => !isAdminView() && !rememberedCanvas(userId))
 const [editor, setEditor] = useState(() => isAdminView() || !!rememberedCanvas(userId))
 const [initialWorkflowId, setInitialWorkflowId] = useState('')
 const [busy, setBusy] = useState(false)
 const [error, setError] = useState('')
 const alive = useRef(true)
 const pending = useRef(false)
 useEffect(() => {
  alive.current = true
  let active = true
  if (!isAdminView() && !rememberedCanvas(userId)) void (async () => {
   try {
    const list = await listWorkflows()
    if (!active) return
    const previous = lastCanvas(list, userId)
    setWorkflows(list)
    setUsed(previous.used)
    if (previous.id) {
     setInitialWorkflowId(previous.id)
     setEditor(true)
    } else if (!previous.used) {
     const sample = await getExampleCanvas()
     if (active) setExample(sample)
    }
   } catch (e) { if (active) setError(e instanceof Error ? e.message : '加载画布失败') }
   finally { if (active) setLoading(false) }
  })()
  return () => { active = false; alive.current = false }
 }, [userId])
 async function newCanvas() {
  if (pending.current) return
  pending.current = true; setBusy(true); setError('')
  try { const detail = await createWorkflow(DEFAULT_WORKFLOW_NAME); if (alive.current) { setInitialWorkflowId(detail.workflow.id); setEditor(true) } }
  catch (e) { if (alive.current) setError(e instanceof Error ? e.message : '新建失败') }
  finally { pending.current = false; if (alive.current) setBusy(false) }
 }
 function selectCanvas(id: string) { if (id) { setInitialWorkflowId(id); setEditor(true) } }
 function retry() { window.location.reload() }
 const onUnavailable = useCallback(() => { setEditor(false); setUsed(true); setLoading(false); setWorkflows([]) }, [])
 return { used, example, workflows, loading, editor, initialWorkflowId, busy, error, newCanvas, selectCanvas, retry, onUnavailable }
}
