// 远程服务器连接的公共 hook:表单状态、连接/断开、目录选择、会话恢复,供编辑器与资产库共用。
// 连接成功后不直接用家目录,而是进入「选择目录」阶段,由用户从根目录 / 开始挑一个工作目录。
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChangeEvent as ReactChangeEvent } from 'react'
import {
  connectRemote,
  disconnectRemote,
  getRemoteSid,
  remoteList,
  remoteStatus,
} from '../../../api/remote'
import type { RemoteEntry, RemoteSession } from '../../../api/remote'
import { pathCrumbs, remoteParent } from '../../../utils/remotePath'

const PROFILE_KEY = 'mojian-remote-profile' // 只存非敏感信息(地址/端口/用户名)
const ROOT_KEY = 'mojian-remote-root' // 各页面选定的工作目录,按 scope 分开存

export type AuthMode = 'password' | 'key'
export type ConnectStage = 'form' | 'dir'

export interface ConnectForm {
  host: string
  port: string
  user: string
  mode: AuthMode
  password: string
  privateKey: string
}

const EMPTY_FORM: ConnectForm = {
  host: '',
  port: '22',
  user: '',
  mode: 'password',
  password: '',
  privateKey: '',
}

function loadProfile(): ConnectForm {
  try {
    const raw = localStorage.getItem(PROFILE_KEY)
    if (!raw) return EMPTY_FORM
    const p = JSON.parse(raw) as Partial<ConnectForm>
    return { ...EMPTY_FORM, ...p, password: '', privateKey: '' }
  } catch {
    return EMPTY_FORM
  }
}

function saveProfile(f: ConnectForm) {
  try {
    // 密码与私钥绝不写入本地存储
    localStorage.setItem(PROFILE_KEY, JSON.stringify({ host: f.host, port: f.port, user: f.user, mode: f.mode }))
  } catch {
    // 忽略
  }
}

// 工作目录随会话有效(会话 id 也存 sessionStorage),刷新页面仍能回到同一目录
function loadRoot(scope: string): string {
  return sessionStorage.getItem(`${ROOT_KEY}:${scope}`) ?? ''
}

function saveRoot(scope: string, root: string) {
  if (root) sessionStorage.setItem(`${ROOT_KEY}:${scope}`, root)
  else sessionStorage.removeItem(`${ROOT_KEY}:${scope}`)
}

function errMsg(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message
  return fallback
}

export type RemoteConnectController = ReturnType<typeof useRemoteConnect>

// scope 区分调用页面(编辑器/资产库),两页可各自打开不同的远程目录
export function useRemoteConnect(scope: string, onConnected?: (s: RemoteSession) => void) {
  const [session, setSession] = useState<RemoteSession | null>(null) // root 为服务器返回的家目录
  const [workDir, setWorkDir] = useState('') // 用户选定的工作目录(未选则为空)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [stage, setStage] = useState<ConnectStage>('form')
  const [form, setForm] = useState<ConnectForm>(loadProfile)
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState('')

  // 目录选择器状态
  const [browsePath, setBrowsePath] = useState('/')
  const [pathInput, setPathInput] = useState('/')
  const [dirs, setDirs] = useState<RemoteEntry[]>([])
  const [browsing, setBrowsing] = useState(false)
  const [browseError, setBrowseError] = useState('')

  const onConnectedRef = useRef(onConnected)
  useEffect(() => {
    onConnectedRef.current = onConnected
  })

  // 列出某个绝对路径下的子目录(目录选择器只关心目录)
  const browse = useCallback(async (p: string) => {
    setBrowsing(true)
    setBrowseError('')
    try {
      const list = await remoteList(p)
      setDirs(list.filter((e) => e.isDir))
      setBrowsePath(p)
      setPathInput(p)
    } catch (err) {
      setBrowseError(errMsg(err, '读取目录失败,可能没有访问权限'))
    } finally {
      setBrowsing(false)
    }
  }, [])

  // 刷新后用 sessionStorage 里的会话 id 探活,连接仍在则连同上次选的目录一起恢复
  useEffect(() => {
    if (!getRemoteSid()) return
    let cancelled = false
    void (async () => {
      try {
        const s = await remoteStatus()
        if (cancelled) return
        if (!s) {
          saveRoot(scope, '') // 会话已失效(如后端重启),连同选定的目录一起丢弃
          return
        }
        setSession(s)
        const saved = loadRoot(scope)
        if (saved) {
          setWorkDir(saved)
          onConnectedRef.current?.({ ...s, root: saved })
        }
      } catch {
        // 后端不可达等异常,保持未连接状态
      }
    })()
    return () => {
      cancelled = true
    }
  }, [scope])

  const openPickerAt = useCallback(
    (p: string) => {
      setStage('dir')
      setBrowseError('')
      setDialogOpen(true)
      void browse(p)
    },
    [browse],
  )

  // 打开目录选择器:已选过目录就从它看起,否则从根目录 / 开始(无参,可直接当 onClick)
  const openDirPicker = useCallback(() => {
    openPickerAt(workDir || '/')
  }, [openPickerAt, workDir])

  // 侧栏点「远程」:未连接弹连接表单,已连接直接进目录选择
  const openDialog = useCallback(() => {
    if (session) {
      openDirPicker()
      return
    }
    setError('')
    setStage('form')
    setDialogOpen(true)
  }, [session, openDirPicker])

  const closeDialog = useCallback(() => {
    setDialogOpen(false)
  }, [])

  function setField<K extends keyof ConnectForm>(key: K, value: ConnectForm[K]) {
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  // 选择本地私钥文件填入(如 ~/.ssh/id_ed25519)
  async function onKeyFile(e: ReactChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setField('privateKey', await file.text())
  }

  async function submit() {
    const host = form.host.trim()
    const user = form.user.trim()
    if (!host || !user) {
      setError('请填写服务器地址与用户名')
      return
    }
    if (form.mode === 'password' && !form.password) {
      setError('请填写登录密码')
      return
    }
    if (form.mode === 'key' && !form.privateKey.trim()) {
      setError('请粘贴或选择私钥文件')
      return
    }
    setConnecting(true)
    setError('')
    try {
      const s = await connectRemote({
        host,
        port: Number(form.port) || 22,
        user,
        password: form.mode === 'password' ? form.password : undefined,
        privateKey: form.mode === 'key' ? form.privateKey : undefined,
      })
      saveProfile(form)
      setSession(s)
      setForm((prev) => ({ ...prev, password: '', privateKey: '' })) // 用完即清
      openPickerAt('/') // 连上后从根目录开始选要打开的目录
    } catch (err) {
      setError(errMsg(err, '连接失败'))
    } finally {
      setConnecting(false)
    }
  }

  const enterDir = useCallback(
    (p: string) => {
      void browse(p)
    },
    [browse],
  )

  const upDir = useCallback(() => {
    void browse(remoteParent(browsePath))
  }, [browse, browsePath])

  const gotoHome = useCallback(() => {
    void browse(session?.root || '/')
  }, [browse, session])

  const gotoInput = useCallback(() => {
    const p = pathInput.trim()
    void browse(p.startsWith('/') ? p : `/${p}`)
  }, [browse, pathInput])

  // 选定某个目录:它成为本页面的工作根目录,页面的相对路径都以它为起点
  function chooseDir(p: string) {
    if (!session) return
    const root = p || '/'
    saveRoot(scope, root)
    setWorkDir(root)
    setDialogOpen(false)
    onConnectedRef.current?.({ ...session, root })
  }

  // 确认打开当前正在浏览的目录
  function confirmDir() {
    chooseDir(browsePath)
  }

  async function disconnect() {
    await disconnectRemote()
    saveRoot(scope, '')
    setSession(null)
    setWorkDir('')
    setDialogOpen(false)
  }

  return {
    session,
    connected: session !== null,
    rootPath: workDir,
    homePath: session?.root ?? '',
    serverLabel: session ? `${session.user}@${session.server}` : '',
    dialogOpen,
    stage,
    openDialog,
    openDirPicker,
    closeDialog,
    form,
    setField,
    onKeyFile,
    connecting,
    error,
    submit,
    disconnect,
    // 目录选择器
    browsePath,
    crumbs: pathCrumbs(browsePath),
    dirs,
    browsing,
    browseError,
    pathInput,
    setPathInput,
    enterDir,
    upDir,
    gotoHome,
    gotoInput,
    chooseDir,
    confirmDir,
  }
}
