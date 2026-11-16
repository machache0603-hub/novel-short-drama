// 站内公告主 hook（契约接口，后端未实现时显示「后端未接入」）。
// 编辑保存带 revision，冲突时保留当前输入；创建复用同一输入的 requestId，避免重复创建。
import { useEffect, useRef, useState } from 'react'
import {
  createAnnouncement, deleteAnnouncement, fetchAnnouncements, offlineAnnouncement, publishAnnouncement, updateAnnouncement,
  type Announcement, type AnnouncementPage,
} from '../../../../api/announcements'
import { ApiError, errorMessage, isNotIntegrated } from '../../../../api/http'
import { usePermissions } from '../../../../hooks/usePermissions'
import { draftFrom, draftInput, draftIssue, emptyDraft, type AnnouncementDraft } from './announcementForm'

type PendingAction = { kind: 'publish' | 'offline' | 'delete'; item: Announcement }

const actionText = {
  publish: { title: '发布公告', confirm: '确认发布', done: '公告已发布。' },
  offline: { title: '下线公告', confirm: '确认下线', done: '公告已下线，用户端不再展示。' },
  delete: { title: '删除公告草稿', confirm: '删除草稿', done: '草稿已删除。' },
}

export function useAnnouncements() {
  const { can } = usePermissions()
  const [status, setStatus] = useState('')
  const [data, setData] = useState<AnnouncementPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [notIntegrated, setNotIntegrated] = useState(false)
  const [editing, setEditing] = useState<Announcement | null>(null)
  const [draft, setDraft] = useState<AnnouncementDraft | null>(null)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [busy, setBusy] = useState(false)
  const lastRequest = useRef({ signature: '', id: '' })
  const list = useRef<AbortController | null>(null)

  async function load(nextStatus: string, page: number) {
    list.current?.abort()
    const controller = new AbortController()
    list.current = controller
    setLoading(true); setError('')
    try {
      const value = await fetchAnnouncements(nextStatus, page, controller.signal)
      if (controller.signal.aborted) return
      setData(value); setNotIntegrated(false)
    } catch (reason) {
      if (controller.signal.aborted) return
      if (isNotIntegrated(reason)) setNotIntegrated(true)
      else setError(errorMessage(reason, '公告读取失败'))
    } finally {
      if (list.current === controller) { list.current = null; setLoading(false) }
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    list.current = controller
    fetchAnnouncements('', 1, controller.signal)
      .then(value => { if (!controller.signal.aborted) setData(value) })
      .catch(reason => {
        if (controller.signal.aborted) return
        if (isNotIntegrated(reason)) setNotIntegrated(true)
        else setError(errorMessage(reason, '公告读取失败'))
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [])

  function requestID(signature: string) {
    if (lastRequest.current.signature !== signature) lastRequest.current = { signature, id: crypto.randomUUID() }
    return lastRequest.current.id
  }

  function openEditor(item?: Announcement) {
    setEditing(item ?? null)
    setDraft(item ? draftFrom(item) : emptyDraft)
    setFormError('')
  }

  function change<K extends keyof AnnouncementDraft>(key: K, value: AnnouncementDraft[K]) {
    setDraft(current => current ? { ...current, [key]: value } : current)
    setFormError('')
  }

  function togglePlacement(value: AnnouncementDraft['placements'][number], checked: boolean) {
    setDraft(current => current ? { ...current, placements: checked ? [...new Set([...current.placements, value])] : current.placements.filter(item => item !== value) } : current)
    setFormError('')
  }

  async function save() {
    if (!draft || saving) return
    const issue = draftIssue(draft)
    if (issue) { setFormError(issue); return }
    setSaving(true); setFormError('')
    try {
      const input = draftInput(draft)
      if (editing) await updateAnnouncement(editing.id, input, editing.revision)
      else await createAnnouncement(input, requestID(JSON.stringify(input)))
      setDraft(null); setEditing(null)
      setMessage(editing ? '公告已保存。' : '草稿已创建，发布后用户端才会看到。')
      void load(status, data?.page ?? 1)
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409) setFormError('公告已被其他管理员修改。当前输入已保留，请复制后关闭并刷新列表再编辑。')
      else setFormError(errorMessage(reason, '保存失败，请重试'))
    } finally {
      setSaving(false)
    }
  }

  async function confirmAction() {
    if (!pending || busy) return
    setBusy(true); setError('')
    try {
      const { kind, item } = pending
      if (kind === 'publish') await publishAnnouncement(item.id, item.revision)
      else if (kind === 'offline') await offlineAnnouncement(item.id, item.revision)
      else await deleteAnnouncement(item.id, item.revision)
      setMessage(actionText[kind].done)
      setPending(null)
      void load(status, data?.page ?? 1)
    } catch (reason) {
      setError(errorMessage(reason, '操作失败，请刷新后重试'))
      setPending(null)
    } finally {
      setBusy(false)
    }
  }

  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 20)))
  return {
    status, data, loading, error, message, notIntegrated, editing, draft, saving, formError, pending, busy, totalPages,
    can: { edit: can('announcements.edit'), publish: can('announcements.publish'), remove: can('announcements.delete') },
    pendingTitle: pending ? actionText[pending.kind].title : '',
    pendingConfirm: pending ? actionText[pending.kind].confirm : '',
    pendingBody: pending ? `${actionText[pending.kind].title}「${pending.item.title}」？${pending.kind === 'publish' ? '发布后按设置的时间与对象投放给用户。' : pending.kind === 'offline' ? '下线后用户端立即停止展示，可重新编辑后再次发布。' : '草稿删除后无法恢复。'}` : '',
    selectStatus: (next: string) => { setStatus(next); void load(next, 1) },
    reload: () => void load(status, data?.page ?? 1),
    goPage: (page: number) => void load(status, page),
    openEditor,
    closeEditor: () => { if (!saving) { setDraft(null); setEditing(null) } },
    change, togglePlacement,
    save: () => void save(),
    ask: (kind: PendingAction['kind'], item: Announcement) => setPending({ kind, item }),
    cancelAction: () => { if (!busy) setPending(null) },
    confirmAction: () => void confirmAction(),
  }
}
