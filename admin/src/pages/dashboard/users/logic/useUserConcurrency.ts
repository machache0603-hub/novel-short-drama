import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from 'react'
import { fetchUserConcurrency, saveUserConcurrency, type UserConcurrencySettings } from '../../../../api/workflowConcurrency'

type User = { id: number; nickname: string }
const errorMessage = (error: unknown) => error instanceof Error ? error.message : '并发设置请求失败'

export function useUserConcurrency(users: User[]) {
  const [rows, setRows] = useState<Record<number, UserConcurrencySettings>>({})
  const [listError, setListError] = useState('')
  const [selected, setSelected] = useState<User | null>(null)
  const [saved, setSaved] = useState<UserConcurrencySettings | null>(null)
  const [followDefault, setFollowDefault] = useState(true)
  const [limit, setLimit] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const reading = useRef<AbortController | null>(null)
  const listReading = useRef<AbortController | null>(null)
  const saveInProgress = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    listReading.current = controller
    if (users.length) {
      fetchUserConcurrency(users.map(user => user.id), controller.signal).then(values => {
        if (controller.signal.aborted) return
        setRows(Object.fromEntries(values.map(value => [value.userId, value])))
        setListError('')
      }).catch(error => {
        if (controller.signal.aborted) return
        setRows({})
        setListError(errorMessage(error))
      })
    }
    return () => controller.abort()
  }, [users])

  useEffect(() => () => reading.current?.abort(), [])

  const read = async (user: User) => {
    reading.current?.abort()
    const controller = new AbortController()
    reading.current = controller
    setLoading(true)
    setError('')
    setSaved(null)
    try {
      const [value] = await fetchUserConcurrency([user.id], controller.signal)
      if (controller.signal.aborted) return
      if (!value) throw new Error('未能读取用户并发设置')
      setSaved(value)
      setFollowDefault(value.limit === 0)
      setLimit(String(value.effectiveLimit))
      setRows(current => ({ ...current, [user.id]: value }))
    } catch (error) {
      if (!controller.signal.aborted) setError(errorMessage(error))
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }
  const open = (user: User) => {
    setSelected(user)
    setMessage('')
    void read(user)
  }
  const close = () => {
    if (saveInProgress.current) return
    reading.current?.abort()
    setSelected(null)
  }
  const reload = () => { if (selected && !saveInProgress.current) void read(selected) }
  const save = async () => {
    if (!selected || !saved || loading || saveInProgress.current) return
    const value = followDefault ? 0 : Number(limit)
    if (!followDefault && (!Number.isInteger(value) || value < 1 || value > 64)) {
      setError('最大并发必须是 1–64 的整数')
      return
    }
    saveInProgress.current = true
    setSaving(true)
    setError('')
    try {
      const updated = await saveUserConcurrency(selected.id, value, saved.revision)
      listReading.current?.abort()
      setRows(current => ({ ...current, [selected.id]: updated }))
      setMessage(`${selected.nickname}：${updated.limit === 0 ? '已恢复默认' : '已设置最大并发'} ${updated.effectiveLimit} 个`)
      setSelected(null)
    } catch (error) {
      setError(errorMessage(error))
    } finally {
      saveInProgress.current = false
      setSaving(false)
    }
  }
  const cancel = (event: SyntheticEvent<HTMLDialogElement>) => { event.preventDefault(); close() }
  const changeLimit = (value: string) => { setLimit(value); setError('') }
  const changeMode = (value: boolean) => { setFollowDefault(value); setError('') }
  const setDialogEl = useCallback((el: HTMLDialogElement | null) => { if (el && !el.open) el.showModal() }, [])
  const labels = Object.fromEntries(Object.values(rows).map(value => [value.userId,
    `${value.limit === 0 ? '默认' : '单独设置'} ${value.effectiveLimit} 个`,
  ]))
  return { labels, listError, selected, saved, followDefault, setFollowDefault: changeMode, limit, setLimit: changeLimit,
    loading, saving, error, message, open, close, reload, save, cancel, setDialogEl }
}

export type UserConcurrencyController = ReturnType<typeof useUserConcurrency>
