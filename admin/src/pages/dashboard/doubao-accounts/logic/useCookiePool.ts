import { useCallback, useEffect, useRef, useState } from 'react'
import { hostedAccountAction, importHostedCookies, readHostedCookies } from '../../../../api/browserHost'
import type { CookieImport, CookieImportResult } from '../../../../api/browserHost'
import type { PoolAccount } from '../../../../api/browserPool'
import { cookieRequests, parseCookieDrafts, validateDrafts } from './cookieImport'
import type { CookieDraft } from './cookieImport'

type Editor = { mode: 'single' | 'batch' | 'edit'; name: string; text: string; id?: string; revision: number; files: CookieDraft[] }
const explain = (e: unknown) => e instanceof Error ? e.message : 'Cookie 操作失败，请重试'

export function useCookiePool(onChanged: () => void) {
  const [editor, setEditor] = useState<Editor | null>(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('')
  const [results, setResults] = useState<CookieImportResult[]>([])
  const requests = useRef<CookieImport[] | null>(null), pending = useRef(false), alive = useRef(true), epoch = useRef(0)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; controller.current?.abort(); requests.current = null }
  }, [])
  const begin = (mode: 'single' | 'batch') => {
    if (pending.current) return
    epoch.current++; requests.current = null; setError(''); setResults([]); setMessage('')
    setEditor({ mode, name: '', text: '', revision: 0, files: [] })
  }
  const cancel = () => { if (!pending.current) { epoch.current++; requests.current = null; setEditor(null); setError('') } }
  const change = (key: 'name' | 'text', value: string) => {
    requests.current = null; setError('')
    setEditor(previous => previous ? { ...previous, [key]: value, ...(key === 'text' ? { files: [] } : {}) } : previous)
  }
  async function edit(account: PoolAccount) {
    if (pending.current) return
    pending.current = true; setBusy(true); setError(''); setResults([]); requests.current = null
    controller.current = new AbortController()
    try {
      const data = await readHostedCookies(account.id, controller.current.signal)
      if (alive.current) { epoch.current++; setEditor({ mode: 'edit', id: account.id, name: account.name, text: data.cookies.length ? JSON.stringify(data.cookies, null, 2) : '', revision: data.revision, files: [] }) }
    } catch (e) { if (alive.current) setError(explain(e)) }
    finally { pending.current = false; if (alive.current) setBusy(false) }
  }
  async function readFiles(files: FileList | null) {
    if (!files?.length || !editor || pending.current) return
    const version = ++epoch.current
    try {
      if (files.length > 20 || editor.mode !== 'batch' && files.length !== 1) throw new Error('单个账号请选择一个文件；批量最多 20 个文件')
      const drafts: CookieDraft[] = []
      for (const file of Array.from(files)) {
        if (file.size > 256 * 1024) throw new Error('单个文件不能超过 256 KiB')
        const text = await file.text()
        drafts.push(...parseCookieDrafts(text, file.name.replace(/\.(json|txt)$/i, '').slice(0, 40), false))
      }
      validateDrafts(drafts)
      if (!alive.current || version !== epoch.current) return
      requests.current = null; setError('')
      setEditor(previous => previous ? previous.mode === 'batch' ? { ...previous, text: '', files: drafts } : { ...previous, text: typeof drafts[0].cookies === 'string' ? drafts[0].cookies : JSON.stringify(drafts[0].cookies, null, 2), name: previous.name || drafts[0].name, files: [] } : previous)
    } catch (e) { if (alive.current && version === epoch.current) setError(explain(e)) }
  }
  async function submit() {
    if (!editor || pending.current) return
    try {
      if (!requests.current) {
        const drafts = editor.files.length ? editor.files : parseCookieDrafts(editor.text, editor.name, editor.mode === 'batch')
        requests.current = cookieRequests(drafts, editor.id ? { id: editor.id, revision: editor.revision } : undefined)
      }
    } catch (e) { setError(explain(e)); return }
    pending.current = true; setBusy(true); setError(''); setMessage('')
    controller.current = new AbortController()
    try {
      const result = await importHostedCookies(requests.current, controller.current.signal)
      if (!alive.current) return
      setResults(result); onChanged()
      const failed = result.filter(r => r.error)
      if (!failed.length) { setEditor(null); requests.current = null }
      else {
        // 成功项立即清除，只保留失败项；请求 ID 保留以核对丢失的回执。
        const retry = failed.map(r => requests.current![r.index])
        requests.current = retry
        setEditor(previous => previous ? previous.mode === 'edit' ? previous : { ...previous, mode: 'batch', text: JSON.stringify(retry.map(({ name, cookies }) => ({ name, cookies })), null, 2), files: [] } : previous)
      }
      setMessage(`已保存 ${result.length - failed.length} 个账号${failed.length ? `，${failed.length} 个未导入，请查看下方原因` : '，等待服务器逐个检查登录状态'}。新账号默认停用，请核验后设置型号和每日上限。`)
    } catch (e) { if (alive.current) setError(`${explain(e)}；可以再次提交核对原请求，不会重复新建账号。`) }
    finally { pending.current = false; if (alive.current) setBusy(false) }
  }
  async function check(accounts: PoolAccount[]) {
    if (pending.current) return
    pending.current = true; setBusy(true); setError(''); setMessage('')
    try {
      for (const account of accounts.filter(a => a.hosted && a.hostProvisioned && !a.removalPending)) {
        if (!alive.current) return
        await hostedAccountAction(account.id, 'check')
      }
      if (alive.current) { setMessage('已加入检查队列；正在生成或管理员操作时会等待空闲，不中断原任务。'); onChanged() }
    } catch (e) { if (alive.current) setError(explain(e)) }
    finally { pending.current = false; if (alive.current) setBusy(false) }
  }
  const setEditorEl = useCallback((el: HTMLElement | null) => { el?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); el?.focus({ preventScroll: true }) }, [])
  return { editor, busy, error, message, results, begin, cancel, change, edit, readFiles, submit, check, setEditorEl }
}
