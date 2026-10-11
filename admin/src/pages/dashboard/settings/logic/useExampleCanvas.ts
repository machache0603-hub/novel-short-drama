import { useEffect, useRef, useState } from 'react'
import { getExampleSettings, getExampleSources, publishExample, type ExampleCanvasSettings, type ExampleSource } from '../../../../api/exampleCanvas'
import { fetchAdminUsers, type AdminUser } from '../../../../api/admin'

export function useExampleCanvas() {
 const [settings, setSettings] = useState<ExampleCanvasSettings | null>(null)
 const [users, setUsers] = useState<AdminUser[]>([])
 const [sources, setSources] = useState<ExampleSource[]>([])
 const [userId, setUserId] = useState(0)
 const [workflowId, setWorkflowId] = useState('')
 const [loading, setLoading] = useState(true)
 const [busy, setBusy] = useState(false)
 const [sourceLoading, setSourceLoading] = useState(false)
 const [error, setError] = useState('')
 const [message, setMessage] = useState('')
 const sequence = useRef({ source: 0, search: 0, alive: true })
 const pending = useRef(false)
 useEffect(() => {
  let active = true
  const requests = sequence.current
  requests.alive = true
  void Promise.all([getExampleSettings(), fetchAdminUsers({ pageSize: 100 })]).then(async ([saved, page]) => {
   if (active) { setSettings(saved); setUsers(page.list); setUserId(saved.sourceUserId); setWorkflowId(saved.sourceWorkflowId) }
   if (saved.sourceUserId) { const list = await getExampleSources(saved.sourceUserId); if (active) setSources(list) }
  }).catch(e => { if (active) setError(e instanceof Error ? e.message : '加载失败') }).finally(() => { if (active) setLoading(false) })
  return () => { active = false; requests.alive = false; requests.source++; requests.search++ }
 }, [])
 async function selectUser(value: string) {
  const id = Number(value), version = ++sequence.current.source
  setUserId(id); setWorkflowId(''); setSources([]); setError(''); setMessage('')
  if (!id) { setSourceLoading(false); return }
  setSourceLoading(true)
  try { const items = await getExampleSources(id); if (sequence.current.alive && version === sequence.current.source) setSources(items) }
  catch (e) { if (sequence.current.alive && version === sequence.current.source) setError(e instanceof Error ? e.message : '读取画布失败') }
  finally { if (sequence.current.alive && version === sequence.current.source) setSourceLoading(false) }
 }
 async function searchUsers(query: string) {
  const version = ++sequence.current.search
  try { const page = await fetchAdminUsers({ query, pageSize: 100 }); if (sequence.current.alive && version === sequence.current.search) setUsers(page.list) }
  catch (e) { if (sequence.current.alive && version === sequence.current.search) setError(e instanceof Error ? e.message : '搜索失败') }
 }
 async function save(enabled: boolean) {
  if (pending.current) return
  pending.current = true; setBusy(true); setError(''); setMessage('')
  try { const next = await publishExample(userId, workflowId, enabled); setSettings(next); setMessage(enabled ? '示例已发布，用户下次进入画布即可查看。' : '示例已停用。') }
  catch (e) { setError(e instanceof Error ? e.message : '保存失败') }
  finally { pending.current = false; setBusy(false) }
 }
 return { missingSourceUser: userId > 0 && !users.some(user => user.id === userId), settings, users, sources, userId, workflowId, setWorkflowId, loading, busy, sourceLoading, error, message, selectUser, searchUsers, save }
}
