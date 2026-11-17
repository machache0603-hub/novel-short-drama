import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type UIEvent } from 'react'
import { AgentSendError, agentCatalog, agentToolResult, createAgentThread, deleteAgentThread, getAgentThread, listAgentThreads, markAgentUndone, renameAgentThread, stopAgent, streamAgent, type AgentCall, type AgentCatalog, type AgentEvent, type AgentThread } from '../../../api/agent'
import { isAdminView } from '../../../utils/adminView'
import { useBalanceFeed } from '../../../hooks/useBalanceFeed'
import { agentExamples, conversationCosts, isPreview, modelLabel, type AgentRegistration, type ToolCard } from './types'
import { stepView, toolResultSummary } from './steps'
import { AGENT_OPEN_EVENT } from './agentEvents'
import { cardStatusText, commandLines, recordStatusText, summarizePreview, type ChangeRecordView, type PreviewView } from './preview'
import { arrowDelta, clampDock, clampFloatPosition, clampSidebar, parseDockWidth, parseFloatPlace, parseSidebarWidth, resizeFloat, FLOAT_EDGES, SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN, type FloatPlace, type ResizeEdge } from './panelGeometry'
import { conversationRows, endsInterrupted, toolOutcomes, CONTINUE_PROMPT, type ToolOutcome } from './conversation'
import { appendLiveCall, appendLiveText, liveSegments, type LiveItem } from './liveTurn'
import { errorText, isLimitCode, toolErrorText, CANVAS_CODE, LIMIT_CODES, type AgentNotice } from './notice'
import { budgetHint, inputBudget } from './inputBudget'
import { useMyModels } from './useMyModels'
import { PERSONAL_HINT } from './myModels'
import { useThreadBilling } from './useThreadBilling'
import { useAgentAccount } from './useAgentAccount'
import { useModelMenu } from './useModelMenu'
import { usePopover } from './usePopover'
import { modelMenuView } from './modelMenu'
import { tokenUsage } from './tokenUsage'
import { microsText } from '../../../utils/billing'
import { filterThreadsByTitle, foreignThread, groupThreads, threadCanvasLabel } from './threads'

const DOCKED_KEY = 'mojian-agent-docked', DOCK_WIDTH_KEY = 'mojian-agent-dock-width', FLOAT_KEY = 'mojian-agent-float', SIDEBAR_KEY = 'mojian-agent-sidebar', SIDEBAR_WIDTH_KEY = 'mojian-agent-sidebar-width'
const viewport = () => ({ width: window.innerWidth, height: window.innerHeight })
const narrowScreen = () => window.matchMedia('(max-width:719px)').matches
// 离底部这么近时视为“在看最新内容”，新内容到达时自动跟随；往上翻后停止跟随。
const FOLLOW_GAP = 64
// 拖动期间直接改 CSS 变量，不触发重渲染；松开（或取消）时调用 done。
function track(move: (event: globalThis.PointerEvent) => void, done: (event: globalThis.PointerEvent) => void) {
  const finish = (event: globalThis.PointerEvent) => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', finish); window.removeEventListener('pointercancel', finish); done(event) }
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', finish); window.addEventListener('pointercancel', finish)
}
function readPreference(key: string) { try { return typeof window === 'undefined' ? null : localStorage.getItem(key) } catch { return null } }
function writePreference(key: string, value: string | null) { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value) } catch { /* 偏好保存失败不影响对话 */ } }

export function useAgentSession(registration: AgentRegistration) {
  const [opened, setOpened] = useState(false), [docked, setDockedState] = useState(() => readPreference(DOCKED_KEY) === '1')
  // 浮动窗口位置/大小与停靠宽度在拖动结束时保存；拖动中直接写到面板的 CSS 变量上。
  const [savedGeometry] = useState(() => ({ place: parseFloatPlace(readPreference(FLOAT_KEY)), dock: parseDockWidth(readPreference(DOCK_WIDTH_KEY)), side: parseSidebarWidth(readPreference(SIDEBAR_WIDTH_KEY)) }))
  const place = useRef<FloatPlace | null>(savedGeometry.place), dockWidth = useRef(savedGeometry.dock), sideWidth = useRef(savedGeometry.side)
  // 对话列表：显示 / 隐藏与宽度都记住；拖动中只改 CSS 变量，松开后更新状态（供分隔条的 aria-valuenow）。
  const [sidebarOpen, setSidebarOpen] = useState(() => readPreference(SIDEBAR_KEY) !== '0'), [sidebarWidth, setSidebarWidth] = useState(savedGeometry.side)
  const [launcherHidden,setLauncherHidden]=useState(()=>{try{return typeof window!=='undefined'&&localStorage.getItem('mojian-agent-launcher-hidden')==='1'}catch{return false}}),[menuOpen,setMenuOpen]=useState(false)
  // 余额由共享源推送；管理员只读查看时使用目录里的管理员本人余额。
  const feed = useBalanceFeed()
  const [catalog, setCatalog] = useState<AgentCatalog | null>(null), [model, setModel] = useState(''), [catalogAvailable, setCatalogAvailable] = useState<number | null>(null)
  const [thread, setThread] = useState<AgentThread | null>(null), [threads, setThreads] = useState<AgentThread[] | null>(null), [historyOpen, setHistoryOpen] = useState(false)
  const [input, setInput] = useState(''), [live, setLive] = useState<LiveItem[]>([]), [writing, setWriting] = useState(false), [busy, setBusy] = useState(false), [notice, setNotice] = useState<AgentNotice | null>(null)
  const [mode, setMode] = useState('ask'), [context, setContext] = useState(true), [cards, setCards] = useState<ToolCard[]>([])
  const [mentionActive, setMentionActive] = useState(0), [mentionClosed, setMentionClosed] = useState<string | null>(null), [openStep, setOpenStep] = useState<string | null>(null)
  // 最近一次已应用的修改：下一轮开始后仍可从历史记录撤销（画布撤销只允许撤最近一步）。
  const [lastApplied, setLastApplied] = useState<{ card: ToolCard; threadId: string } | null>(null)
  const [showJump, setShowJump] = useState(false)
  const [threadQuery, setThreadQuery] = useState(''), [searchResults, setSearchResults] = useState<{ query: string; list: AgentThread[] } | null>(null)
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null), [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const source = useRef(registration), active = useRef<{ controller: AbortController; threadId: string; scope: string } | null>(null)
  const panel = useRef<HTMLElement | null>(null), messages = useRef<HTMLDivElement | null>(null), inputEl = useRef<HTMLTextAreaElement | null>(null)
  const follow = useRef(true), lastInPanel = useRef(false), escapeRef = useRef<() => void>(() => {}), skipRenameBlur = useRef(false)
  const confirmTimer = useRef(0), searchTimer = useRef(0), searchAbort = useRef<AbortController | null>(null)
  useLayoutEffect(() => { source.current = registration }, [registration])
  const load = useCallback(async () => {
    try {
      const next=await agentCatalog(source.current.page, 'operate')
      setCatalog(next); setModel(previous => next.models.some(item => item.ref === previous) ? previous : next.models.some(item => item.ref === next.defaultModel) ? next.defaultModel : next.models[0]?.ref || '')
      setCatalogAvailable(next.available === undefined ? null : Number(next.available))
    } catch (e) { setNotice({ kind: 'info', text: errorText(e, '助手加载失败') }) }
  }, [])
  // 我的模型保存后刷新模型菜单并选中刚保存的模型（模型来源与费用归属仍由服务器判断）。
  const myModels = useMyModels(ref => { if (ref) setModel(ref); void load() })
  // 费用明细（只读诊断）：代看时接口不对管理员开放该路径，不提供入口。
  const billing = useThreadBilling(thread, catalog?.models ?? [])
  // 输入区左下角的“+”菜单（附带页面、引用任务）与模式菜单；对话列表每行的“⋯”菜单（重命名、删除）。
  const plusMenu = usePopover('plus'), modeMenu = usePopover('mode'), rowPop = usePopover('row')
  const [rowMenuId, setRowMenuId] = useState<string | null>(null)
  const [hour] = useState(() => new Date().getHours())
  // 输入区的模型上拉菜单；“管理我的模型”进入设置页的“我的模型”，关闭设置后回到模型按钮。
  const modelMenu = useModelMenu({ disabled: busy, onPick: ref => selectModel(ref), onManage: isAdminView() ? undefined : back => account.showModels(back) })
  const account = useAgentAccount({ models: myModels,
    closeOtherMenus: () => { setMenuOpen(false); setHistoryOpen(false); modelMenu.close(); plusMenu.close(); modeMenu.close(); rowPop.close() }, requestLeave: registration.requestLeave })
  const toggle = useCallback(() => { setOpened(value => !value); void load() }, [load])
  const open = useCallback(() => { setOpened(true); void load() }, [load])
  function setDocked(value: boolean) { setDockedState(value); writePreference(DOCKED_KEY, value ? '1' : null) }
  const close = useCallback(() => setOpened(false), [])
  function hideLauncher(){setLauncherHidden(true);setMenuOpen(false);try{localStorage.setItem('mojian-agent-launcher-hidden','1')}catch{/* 偏好保存失败不影响对话 */}}
  function showLauncher(){setLauncherHidden(false);setMenuOpen(false);try{localStorage.removeItem('mojian-agent-launcher-hidden')}catch{/* 偏好保存失败不影响对话 */}}
  useEffect(() => {
    function key(event: globalThis.KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'j') { event.preventDefault(); toggle() }
      // 焦点在面板内时由面板自己处理 Esc；焦点落回页面（如刚点过的按钮消失）且最后操作的是面板时，仍关闭面板最上面的一层。
      if (event.key === 'Escape' && lastInPanel.current && (event.target === document.body || event.target === document.documentElement)) escapeRef.current()
    }
    // 记录最后一次点击或聚焦是否在面板内：在画布上点过之后按 Esc（取消选择、关闭其他弹窗）不关闭助手，
    // 即使画布没有拿走焦点；键盘 Tab 进面板或用 Ctrl+J 打开时照常可用。
    function mark(event: Event) { lastInPanel.current = event.target instanceof Node && !!panel.current?.contains(event.target) }
    window.addEventListener('keydown', key)
    document.addEventListener('pointerdown', mark, true)
    document.addEventListener('focusin', mark, true)
    window.addEventListener(AGENT_OPEN_EVENT, open)
    return () => { window.removeEventListener('keydown', key); document.removeEventListener('pointerdown', mark, true); document.removeEventListener('focusin', mark, true); window.removeEventListener(AGENT_OPEN_EVENT, open); active.current?.controller.abort() }
  }, [toggle, open])
  useEffect(() => { if (opened) inputEl.current?.focus(); else source.current.highlight?.(null) }, [opened])
  useEffect(()=>{
    if(!opened)return
    let alive=true
    // 打开时刷新对话列表（浮动窗口左侧常驻显示）；读取失败保留旧列表。
    void listAgentThreads().then(list=>{if(alive)setThreads(list)}).catch(()=>{/* 历史入口可重试 */})
    return()=>{alive=false}
  },[opened])
  useEffect(()=>{if(!menuOpen)return;const outside=(event:globalThis.PointerEvent)=>{if(!(event.target instanceof Element)||!event.target.closest('[data-agent-menu]'))setMenuOpen(false)};document.addEventListener('pointerdown',outside);return()=>document.removeEventListener('pointerdown',outside)},[menuOpen])
  useEffect(()=>{if(!historyOpen)return;const outside=(event:globalThis.PointerEvent)=>{if(!(event.target instanceof Element)||!event.target.closest('[data-agent-history]'))setHistoryOpen(false)};document.addEventListener('pointerdown',outside);return()=>document.removeEventListener('pointerdown',outside)},[historyOpen])
  // 只在用户停留在底部附近时跟随新内容；往上翻阅时不打断。
  useEffect(() => { if (follow.current) messages.current?.scrollTo({ top: messages.current.scrollHeight, behavior: 'instant' }) }, [live, cards, thread])
  useEffect(() => () => { window.clearTimeout(confirmTimer.current); window.clearTimeout(searchTimer.current); searchAbort.current?.abort() }, [])
  // 画布切换撤销未执行的浏览器调用，保留服务器已保存的消息。
  useEffect(() => { const current = active.current; if (current && current.scope !== registration.scope) current.controller.abort() }, [registration.scope])
  const currentCanvas = isAdminView() ? '' : registration.canvasId
  const foreign = foreignThread(thread, currentCanvas)
  function followLatest() { follow.current = true; setShowJump(false) }
  function onMessagesScroll(event: UIEvent<HTMLDivElement>) {
    const el = event.currentTarget, near = el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_GAP
    follow.current = near; setShowJump(!near)
  }
  function jumpToLatest() { followLatest(); messages.current?.scrollTo({ top: messages.current.scrollHeight, behavior: 'smooth' }) }
  const reset = () => { if (busy) return; source.current.highlight?.(null); setThread(null); setCards([]); setLive([]); setNotice(null); setHistoryOpen(false); setContext(true); followLatest() }
  async function history() { try { setThreads(await listAgentThreads()) } catch (e) { setNotice({ kind: 'info', text: errorText(e, '对话列表读取失败') }) } }
  async function refreshThreads() { try { setThreads(await listAgentThreads()) } catch { /* 列表刷新失败不影响对话 */ } }
  function toggleHistory() { if (historyOpen) setHistoryOpen(false); else { setHistoryOpen(true); void history() } }
  function closeHistory() { setHistoryOpen(false) }
  async function openThread(id: string) {
    if (busy) return
    try {
      const next = await getAgentThread(id)
      setThread(next); setCards([]); setLive([]); setHistoryOpen(false); followLatest()
      const last = next.messages.at(-1)
      setNotice(endsInterrupted(next.messages) && !foreignThread(next, currentCanvas) ? { kind: 'interrupted', text: isLimitCode(last?.code) ? last?.content || '请新建对话继续' : '上一轮已中断，可点击继续', code: last?.code } : null)
    } catch (e) { setNotice({ kind: 'info', text: errorText(e, '对话读取失败') }) }
  }
  // 删除对话两步确认：先在这一行确认，4 秒不操作自动恢复。
  function cancelDelete() { window.clearTimeout(confirmTimer.current); setConfirmDelete(null) }
  function askDelete(id: string) {
    if (busy) return
    setConfirmDelete(id); window.clearTimeout(confirmTimer.current)
    confirmTimer.current = window.setTimeout(() => setConfirmDelete(value => value === id ? null : value), 4000)
  }
  async function removeThread(id: string) {
    cancelDelete()
    if (busy) return
    try {
      await deleteAgentThread(id)
      if (thread?.id === id) reset()
      setLastApplied(value => value?.threadId === id ? null : value)
      setSearchResults(value => value && { ...value, list: value.list.filter(item => item.id !== id) })
      await history()
    } catch (e) { setNotice({ kind: 'info', text: errorText(e, '删除失败') }) }
  }
  // 改名：回车或离开输入框保存，Esc 放弃；回答进行中的对话不能改名。
  function startRename(item: AgentThread) { if (busy && item.id === thread?.id) return; cancelDelete(); setRenaming({ id: item.id, title: item.title }) }
  function setRenameTitle(title: string) { setRenaming(value => value && { ...value, title }) }
  async function commitRename() {
    if (skipRenameBlur.current) { skipRenameBlur.current = false; return }
    const target = renaming
    setRenaming(null)
    if (!target) return
    const title = target.title.replace(/\s+/g, ' ').trim(), before = threads?.find(item => item.id === target.id)?.title
    if (!title || title === before) return
    if ([...title].length > 60) { setNotice({ kind: 'info', text: '对话名称最多 60 字' }); return }
    try {
      await renameAgentThread(target.id, title)
      const rename = (item: AgentThread) => item.id === target.id ? { ...item, title, titleSet: true } : item
      setThreads(list => list?.map(rename) ?? list); setThread(value => value && rename(value)); setSearchResults(value => value && { ...value, list: value.list.map(rename) })
    } catch (e) { setNotice({ kind: 'info', text: errorText(e, '改名失败') }) }
  }
  function renameKey(event: KeyboardEvent<HTMLInputElement>) {
    event.stopPropagation()
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() }
    if (event.key === 'Escape') { event.preventDefault(); skipRenameBlur.current = true; setRenaming(null) }
  }
  // 搜索：标题在本地即时筛选，正文由服务器查找并返回命中片段。
  function changeThreadQuery(value: string) {
    setThreadQuery(value); window.clearTimeout(searchTimer.current); searchAbort.current?.abort()
    const query = value.trim()
    if (!query) { setSearchResults(null); return }
    searchTimer.current = window.setTimeout(() => {
      const controller = new AbortController(); searchAbort.current = controller
      listAgentThreads(query, controller.signal).then(list => { if (!controller.signal.aborted) setSearchResults({ query, list }) }, () => { /* 正文搜索失败时保留标题筛选结果 */ })
    }, 250)
  }
  function searchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Escape' || !threadQuery) return
    event.preventDefault(); event.stopPropagation(); changeThreadQuery('')
  }
  async function receive(event: AgentEvent, session: NonNullable<typeof active.current>) {
    if (active.current !== session || session.controller.signal.aborted) return
    if (event.type === 'text_delta') { setLive(items => appendLiveText(items, event.text ?? '')); setWriting(true) }
    if (event.type === 'error') setNotice({ kind: 'interrupted', text: event.text || '本轮未完成', code: event.code })
    if (event.type === 'done' && event.thread) { setThread(event.thread); setLive([]); setWriting(false) }
    if (event.type === 'tool_result') { setWriting(false); setCards(value => value.map(card => card.call.id === event.text && card.status === 'running' ? { ...card, status: 'done' } : card)) }
    // 服务器判定调用不合法、未执行：显示原因，模型会收到同样的原因并改正。
    if (event.type === 'tool_rejected' && event.call) {
      const call = event.call, reason = event.text || '参数不合法'
      setWriting(false); setLive(items => appendLiveCall(items, call.id))
      setCards(value => [...value, { call, runId: event.runId ?? '', status: 'failed', failure: reason, result: `未执行：${reason}` }])
      return
    }
    if (event.type !== 'tool_call' || !event.call || !event.runId) return
    const call = event.call, runId = event.runId
    setWriting(false); setLive(items => appendLiveCall(items, call.id))
    setCards(value => [...value, { call, runId, status: 'running' }])
    try {
      if (source.current.scope !== session.scope) throw new Error('画布已切换，此工具作废')
      const value = await source.current.execute(call)
      if (active.current !== session || source.current.scope !== session.scope) return
      if (isPreview(value)) setCards(cards => cards.map(card => card.call.id === call.id ? { ...card, preview: value, status: 'preview' } : card))
      else {
        const result = toolResultSummary(call.name, value)
        setCards(cards => cards.map(card => card.call.id === call.id ? { ...card, result } : card))
        await agentToolResult(session.threadId, runId, call.id, value)
      }
    } catch (e) {
      if (active.current !== session) return
      // 把具体原因回给模型，让它换个做法；原因显示在这一步上，不弹到底部提示条。
      const reason = toolErrorText(e)
      setCards(cards => cards.map(card => card.call.id === call.id ? { ...card, status: 'failed', failure: reason, result: `未完成：${reason}` } : card))
      await agentToolResult(session.threadId, runId, call.id, { error: reason }).catch(() => {})
    }
  }
  const chosenModel = catalog?.models.find(item => item.ref === model)
  // 模型菜单分“网站模型 / 我的模型”；管理员代看时使用管理员本人的模型，不提供管理入口（被查看用户的数据只读）。
  const canManageModels = !isAdminView()
  const menuView = modelMenuView(catalog?.models ?? [], modelMenu.query, canManageModels, modelMenu.expanded, model)
  const personalModel = chosenModel?.source === 'user'
  const freeModel = chosenModel?.priceDescription?.status === 'free'
  const unpricedModel = !personalModel && chosenModel?.priceDescription?.status === 'unpriced'
  const canOperate=!registration.readOnlyReason&&!!chosenModel?.capabilities.tools
  const pendingConfirmation=cards.some(card=>card.status==='preview')
  const visibleMessages=thread?.messages.filter(message=>message.role!=='tool')??[]
  function selectModel(ref:string) { setModel(ref);if(!catalog?.models.find(item=>item.ref===ref)?.capabilities.tools)setMode('ask') }
  const available = !isAdminView() && feed.balance ? Number(feed.balance.available) : catalogAvailable
  const noBalance = !personalModel && !freeModel && available !== null && available <= 0
  const costLimit = catalog?.costLimitMicros ?? 0, threadCost = thread?.costMicros ?? 0
  // 对话费用上限只约束网站模型；我的模型不产生本站费用，不受限制（服务器同样按来源判断）。
  const atCostLimit = !!thread && !personalModel && !freeModel && costLimit > 0 && threadCost >= costLimit
  const budget = inputBudget(input)
  const canSend = !!model && !!input.trim() && !busy && !noBalance && !unpricedModel && !budget.over && !foreign && !atCostLimit
  async function send(content = input, modeOverride?: string) {
    if (busy || active.current || !model || !content.trim() || noBalance || unpricedModel || inputBudget(content).over || foreign || atCostLimit) return
    source.current.highlight?.(null)
    setBusy(true); setNotice(null); setLive([]); setWriting(false); setInput(''); setCards([]); setHistoryOpen(false); setOpenStep(null); followLatest()
    const target = source.current, session = { controller: new AbortController(), threadId: '', scope: target.scope }
    const before = thread
    let created: AgentThread | null = null
    active.current = session
    try {
      const current = before ?? (created = await createAgentThread(isAdminView() ? '' : target.canvasId))
      if (session.controller.signal.aborted || source.current.scope !== session.scope) throw new Error('对话创建期间已停止或切换画布')
      if (created?.trimmed) setNotice({ kind: 'info', text: `已自动清理 ${created.trimmed} 个最久未使用的对话` })
      session.threadId = current.id
      setThread({ ...current, messages: [...current.messages, { id: crypto.randomUUID(), role: 'user', content }] })
      const docs = !chosenModel?.capabilities.tools ? { sections: (await import('../../../pages/docs/logic/docsSearch')).searchDocs(content) } : undefined
      if (session.controller.signal.aborted || source.current.scope !== session.scope) throw new Error('对话已停止或画布已切换')
      await streamAgent(current.id, { content, model, page: target.page, mode: target.readOnlyReason ? 'ask' : modeOverride ?? mode, canvasId: isAdminView() ? '' : target.canvasId, readOnly: !!target.readOnlyReason, context: context ? target.summarize() : undefined, docs }, session.controller.signal, event => { void receive(event, session) })
    } catch (e) {
      if (session.controller.signal.aborted) setNotice({ kind: 'interrupted', text: '本轮已中断，未执行的工具已作废；已应用的修改保留' })
      else if (e instanceof AgentSendError && e.kind === 'rejected') {
        // 没有受理、消息没有保存：撤回刚显示的消息，把内容放回输入框（“继续”提示不放回）。
        setThread(created ?? before)
        if (content !== CONTINUE_PROMPT) setInput(value => value || content)
        setLive([])
        setNotice({ kind: 'rejected', text: e.message, code: e.code })
      } else setNotice({ kind: 'interrupted', text: errorText(e, '本轮已中断，可以继续'), code: e instanceof AgentSendError ? e.code : undefined })
    }
    finally { if (active.current === session) active.current = null; setBusy(false); setWriting(false); setCards(value => value.map(card => card.status === 'preview' || card.status === 'running' ? { ...card, status: 'expired' } : card)); void load(); void refreshThreads() }
  }
  async function stop() { const current = active.current; if (!current) return; current.controller.abort();setCards(value=>value.map(card=>card.status==='preview'||card.status==='running'?{...card,status:'expired'}:card));if(!current.threadId)return;try { await stopAgent(current.threadId) } catch { setNotice({ kind: 'info', text: '本轮已停止等待，请重新加载核对已保存的消息' }) } }
  async function decide(callId: string, apply: boolean) {
    const current = active.current, card = cards.find(item => item.call.id === callId)
    if (!current || current.controller.signal.aborted || !card || card.status !== 'preview' || !card.preview || current.scope !== source.current.scope) return
    if (apply && card.preview.destructiveCount > 10 && !card.secondConfirm) { setCards(value => value.map(item => item === card ? { ...item, secondConfirm: true } : item)); return }
    setCards(value => value.map(item => item === card ? { ...item, status: apply ? 'running' : 'cancelled' } : item))
    let result: { undoId?: string; cancelled?: boolean }
    try {
      result = apply ? await card.preview.apply(!!card.secondConfirm) : { cancelled: true }
      const undoId = 'undoId' in result ? result.undoId : undefined
      setCards(value => value.map(item => item.call.id === callId ? { ...item, status: apply ? 'applied' : 'cancelled', undoId } : item))
      if (apply && undoId) setLastApplied({ card: { ...card, status: 'applied', undoId }, threadId: current.threadId })
    } catch (e) {
      // 未应用：卡片显示原因，同样的原因回给模型，模型可按当前画布重新预览。
      const reason = errorText(e, '操作未应用')
      setCards(value => value.map(item => item.call.id === callId ? { ...item, status: 'failed', failure: reason } : item))
      await agentToolResult(current.threadId, card.runId, callId, { error: `操作未应用：${reason}` }).catch(() => {})
      return
    }
    try { await agentToolResult(current.threadId, card.runId, callId, result) }
    catch { setNotice({ kind: 'info', text: apply ? '修改已应用，助手未收到回执。请先核对画布；可停止本轮或撤销。' : '操作已取消，回传未完成。可停止本轮后继续。' }) }
  }
  function undo(callId: string) {
    const card = cards.find(item => item.call.id === callId && item.undoId) ?? (lastApplied?.card.call.id === callId ? lastApplied.card : undefined)
    if (!card?.undoId || !card.preview) return
    // 画布撤销被拦下（如生成中、之后已有新编辑）时报出原因，卡片保持“已应用”。
    try { card.preview.undo(card.undoId) } catch (e) { setNotice({ kind: 'info', text: errorText(e, '撤销未完成') }); return }
    const threadId = lastApplied?.card.call.id === callId ? lastApplied.threadId : active.current?.threadId || thread?.id
    setCards(value => value.map(item => item.call.id === callId ? { ...item, status: 'undone', undoId: undefined } : item))
    setLastApplied(value => value?.card.call.id === callId ? null : value)
    setThread(value => value && { ...value, messages: value.messages.map(message => message.role === 'tool' && message.callId === callId ? { ...message, status: 'undone' } : message) })
    // 记入对话：历史显示“已撤销”，下一轮告诉助手这次修改已不存在。
    if (threadId) markAgentUndone(threadId, callId).catch(() => setNotice({ kind: 'info', text: '已撤销，但未能记入对话；助手下一轮可能仍以为这次修改还在。' }))
  }
  function repreview(reason: string) {
    if (busy) return
    const operate = canOperate ? 'operate' : undefined
    if (operate) setMode(operate)
    void send(`上次的画布修改没有应用（原因：${reason}）。请按当前画布重新预览。`, operate)
  }
  const mentionQuery = mentionClosed === input ? undefined : /@([^@\n]*)$/.exec(input)?.[1]
  const mentions = mentionQuery === undefined ? [] : (registration.mentions?.() ?? []).filter(item => item.title.includes(mentionQuery) || item.id.includes(mentionQuery)).slice(0, 12)
  function pickMention(index: number) { const item = mentions[index]; if (item) setInput(value => value.replace(/@[^@\n]*$/, `@${item.title}(${item.id}) `)); inputEl.current?.focus() }
  // Esc 一次只关最上面的一层：设置 / 余额 → 费用明细 → 模型菜单 → 删除确认 → @ 引用菜单 → 对话历史 / 更多菜单 → 展开的步骤 → 面板。
  function escape() {
    if (!opened) return
    if (account.escape()) return
    if (billing.open) { billing.hide(); return }
    if (modelMenu.open) { modelMenu.close(true); return }
    if (plusMenu.open) { plusMenu.close(true); return }
    if (modeMenu.open) { modeMenu.close(true); return }
    if (rowPop.open) { rowPop.close(true); return }
    if (confirmDelete) { cancelDelete(); return }
    if (mentions.length) { setMentionClosed(input); return }
    if (historyOpen) { setHistoryOpen(false); return }
    if (menuOpen) { setMenuOpen(false); return }
    if (openStep) { setOpenStep(null); return }
    close()
  }
  useLayoutEffect(() => { escapeRef.current = escape })
  function onKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Escape' && !lastInPanel.current) return
    event.stopPropagation(); if (event.nativeEvent.isComposing) return
    if(event.key==='Tab'){onPanelKey(event);return}
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='j'){event.preventDefault();toggle();return}
    if(event.key==='Escape'){event.preventDefault();escape();return}
    if (mentions.length && ['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) { event.preventDefault(); if (event.key === 'Enter') pickMention(mentionActive % mentions.length); else setMentionActive(value => (value + (event.key === 'ArrowDown' ? 1 : mentions.length - 1)) % mentions.length); return }
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send() }
  }
  function applyGeometry(el: HTMLElement) {
    const current = place.current
    if (current) { el.style.setProperty('--agent-x', `${current.x}px`); el.style.setProperty('--agent-y', `${current.y}px`); el.style.setProperty('--agent-w', `${current.width}px`); el.style.setProperty('--agent-h', `${current.height}px`) }
    else for (const name of ['--agent-x', '--agent-y', '--agent-w', '--agent-h']) el.style.removeProperty(name)
    el.style.setProperty('--agent-dock-width', `${dockWidth.current}px`)
    el.style.setProperty('--agent-side-w', `${sideWidth.current}px`)
  }
  function savePlace() { writePreference(FLOAT_KEY, place.current ? JSON.stringify(place.current) : null) }
  const rectOf = (el: HTMLElement) => { const rect = el.getBoundingClientRect(); return { left: rect.left, top: rect.top, width: rect.width, height: rect.height } }
  function moveTo(el: HTMLElement, rect: ReturnType<typeof rectOf>, x: number, y: number) { place.current = { ...clampFloatPosition(x, y, rect, viewport()), width: Math.round(rect.width), height: Math.round(rect.height) }; applyGeometry(el) }
  // 浮动窗口：按住头部空白处拖动（鼠标、触屏、触控笔），整体保持在视口内。
  function startDrag(event: PointerEvent<HTMLElement>) {
    const el = panel.current
    if (!el || docked || event.button !== 0 || narrowScreen() || (event.target instanceof Element && event.target.closest('button, a, input, select, textarea, [role=dialog]'))) return
    event.preventDefault()
    const rect = rectOf(el), start = { x: event.clientX, y: event.clientY }
    const dragTo = (e: globalThis.PointerEvent) => moveTo(el, rect, rect.left + e.clientX - start.x, rect.top + e.clientY - start.y)
    el.dataset.dragging = 'true'
    track(dragTo, e => { dragTo(e); delete el.dataset.dragging; savePlace() })
  }
  // 调整大小：浮动时拖四边四角，只移动被拖的边；停靠时拖左边缘只调宽度。
  function resize(event: PointerEvent<HTMLElement>, edge: ResizeEdge) {
    const el = panel.current
    if (!el || event.button !== 0) return
    event.preventDefault()
    const rect = rectOf(el), start = { x: event.clientX, y: event.clientY }
    if (docked) {
      const dockTo = (e: globalThis.PointerEvent) => { dockWidth.current = clampDock(rect.width + start.x - e.clientX); applyGeometry(el) }
      track(dockTo, e => { dockTo(e); writePreference(DOCK_WIDTH_KEY, String(dockWidth.current)) })
      return
    }
    const sizeTo = (e: globalThis.PointerEvent) => { place.current = resizeFloat(rect, edge, e.clientX - start.x, e.clientY - start.y, viewport()); applyGeometry(el) }
    el.dataset.resizing = edge
    track(sizeTo, e => { sizeTo(e); delete el.dataset.resizing; savePlace() })
  }
  // 键盘：聚焦“移动窗口”后方向键移动，聚焦缩放把手后方向键调整大小（停靠时左右键调宽度）；Shift 加大步长。
  function moveByKey(event: KeyboardEvent<HTMLElement>) {
    const el = panel.current, delta = arrowDelta(event.key, event.shiftKey)
    if (!el || !delta || docked) return
    event.preventDefault(); event.stopPropagation()
    const rect = rectOf(el)
    moveTo(el, rect, rect.left + delta.dx, rect.top + delta.dy); savePlace()
  }
  function resizeByKey(event: KeyboardEvent<HTMLElement>) {
    const el = panel.current, delta = arrowDelta(event.key, event.shiftKey)
    if (!el || !delta) return
    event.preventDefault(); event.stopPropagation()
    const rect = rectOf(el)
    if (docked) { dockWidth.current = clampDock(rect.width - delta.dx); applyGeometry(el); writePreference(DOCK_WIDTH_KEY, String(dockWidth.current)); return }
    place.current = resizeFloat(rect, 'se', delta.dx, delta.dy, viewport()); applyGeometry(el); savePlace()
  }
  function resetPlace() { setMenuOpen(false); place.current = null; savePlace(); if (panel.current) applyGeometry(panel.current) }
  function resetAccountLayout() { resetPlace(); resetSidebarWidth() }
  function toggleSidebar() { const next = !sidebarOpen; setSidebarOpen(next); writePreference(SIDEBAR_KEY, next ? null : '0') }
  function commitSidebar(el: HTMLElement, width: number) { sideWidth.current = width; applyGeometry(el); setSidebarWidth(width); writePreference(SIDEBAR_WIDTH_KEY, width === SIDEBAR_DEFAULT ? null : String(width)) }
  // 拖对话列表右侧的分隔条调宽；聚焦分隔条后左右方向键调整，双击恢复默认宽度。
  function resizeSidebar(event: PointerEvent<HTMLElement>) {
    const el = panel.current
    if (!el || event.button !== 0) return
    event.preventDefault()
    const start = event.clientX, from = sideWidth.current, panelWidth = el.getBoundingClientRect().width
    const widthAt = (e: globalThis.PointerEvent) => clampSidebar(from + e.clientX - start, panelWidth)
    el.dataset.resizing = 'sidebar'
    track(e => { sideWidth.current = widthAt(e); applyGeometry(el) }, e => { delete el.dataset.resizing; commitSidebar(el, widthAt(e)) })
  }
  function sidebarByKey(event: KeyboardEvent<HTMLElement>) {
    const el = panel.current, delta = arrowDelta(event.key, event.shiftKey)
    if (!el || !delta?.dx) return
    event.preventDefault(); event.stopPropagation()
    commitSidebar(el, clampSidebar(sideWidth.current + delta.dx, el.getBoundingClientRect().width))
  }
  function resetSidebarWidth() { if (panel.current) commitSidebar(panel.current, SIDEBAR_DEFAULT) }
  function continueTurn() { void send(CONTINUE_PROMPT) }
  function dismissNotice() { setNotice(null) }
  function onPanelKey(event:KeyboardEvent<HTMLElement>){
    if(event.key==='Escape'){if(!lastInPanel.current)return;event.preventDefault();event.stopPropagation();escape();return}
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='j'){event.preventDefault();event.stopPropagation();toggle();return}
    if(event.key!=='Tab'||!narrowScreen())return
    const items=Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),select:not(:disabled),textarea:not(:disabled),input:not(:disabled),a[href]')??[]).filter(item=>item.getClientRects().length>0),first=items[0],last=items.at(-1)
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus()}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus()}
  }
  // 费用：本对话累计与上限；到 80% 变色提醒，到上限后只能新建对话。
  // 已结算与待核对分开显示：待核对是缺少真实用量或超出报价时保留的预留金额，不是已扣费用。
  const { pending: pendingCost, settled: settledCost, unknown: legacyCost } = conversationCosts(thread)
  const yuan = (micros: number) => microsText(micros).slice(1)
  const costLabel=`${isAdminView()?'管理员本人费用 · ':''}本次对话 已结算 ¥${yuan(settledCost)}${pendingCost > 0 ? ` · 待核对 ¥${yuan(pendingCost)}` : ''}${legacyCost > 0 ? ` · 历史未拆分 ¥${yuan(legacyCost)}` : ''}${costLimit?` / 上限 ${microsText(costLimit)}`:''}${personalModel ? ' · 我的模型不扣本站余额' : ''}`
  const costWarn = costLimit > 0 && threadCost >= costLimit * 0.8
  const composerHint = budget.over || budget.near ? budgetHint(budget) : foreign ? '其他画布的对话只能查看' : unpricedModel ? '当前模型未定价，请重选模型或联系管理员' : atCostLimit ? '本对话已达费用上限，请新建对话' : noBalance ? '余额不足' : 'Enter 发送 · Shift+Enter 换行 · @ 引用任务'
  const hintWarn = budget.over || atCostLimit || noBalance || unpricedModel
  // 不能发送或接近长度上限的原因只放在发送按钮的提示里，不在输入区显示提醒行。
  const sendTitle = budget.over || budget.near || foreign || unpricedModel || atCostLimit || noBalance ? composerHint : '发送（Enter）'
  // 输入区的上下文用量圆环：本对话上游报告的 Token 用量与当前模型上下文上限。
  const tokens = tokenUsage(thread?.messages ?? [], chosenModel?.capabilities.maxContext ?? 0)
  // 头部费用标签：本对话合计（我的模型不扣本站余额）；完整说明在提示与无障碍名称中，可点开费用明细。
  const costShort = `${isAdminView() ? '管理员本人费用 · ' : ''}${personalModel ? '我的模型不扣本站余额' : `¥${yuan(threadCost)}${costLimit ? ` / ${microsText(costLimit)}` : ''}`}`
  // 提示条：到费用上限但没有其他提示时，也给出“新建对话”。
  const shownNotice: AgentNotice | null = notice ?? (atCostLimit && !foreign ? { kind: 'rejected', text: '本对话已达到费用上限，请新建对话继续', code: LIMIT_CODES[0] } : null)
  const noticeContinue = shownNotice?.kind === 'interrupted' && !isLimitCode(shownNotice.code) && !busy && !foreign
  const noticeNew = !!shownNotice && (isLimitCode(shownNotice.code) || shownNotice.code === CANVAS_CODE) && !busy
  const noticeDismissible = !!notice && !busy
  const foreignInfo = foreign && thread ? { name: threadCanvasLabel(thread), canOpen: !!registration.openCanvas } : null
  function openOriginCanvas() { if (thread?.canvasId) registration.openCanvas?.(thread.canvasId) }
  const mentionItems=mentions.map(item=>({assetId:item.id,name:item.title,kind:'任务',thumb:'',source:'画布'}))
  const examples = agentExamples(mode, registration.selectionCount ?? 0)
  // 读取类工具显示为一行步骤，点击展开参数与结果；只为展开的那一项读取任务名称。
  const titleOf = (id: string) => { const title = registration.mentions?.().find(item => item.id === id)?.title; return title ? `「${title}」` : id }
  const noTitles = (id: string) => id
  const recordTitle = (id: string) => `「${registration.mentions?.().find(item => item.id === id)?.title ?? id}」`
  const outcomes = toolOutcomes(thread?.messages ?? [])
  const stepOf = (call: AgentCall, card?: ToolCard, outcome?: ToolOutcome) => {
    const state = card ? card.status === 'running' ? 'running' : card.status === 'expired' ? 'expired' : card.status === 'failed' ? 'failed' : 'done' : outcome?.state === 'failed' ? 'failed' : 'done'
    const result = card?.result ?? (outcome?.state === 'failed' ? `未完成：${outcome.error}` : outcome?.value ? toolResultSummary(call.name, outcome.value) : '')
    return stepView(call.id, call, state, call.id === openStep ? titleOf : noTitles, result)
  }
  function toggleStep(key: string) { setOpenStep(value => value === key ? null : key) }
  // 修改预览显示为可确认的卡片；涉及的已有任务可高亮和定位（只改视图）。
  const previewOf = (card: ToolCard): PreviewView => ({ card, status: cardStatusText(card), summary: summarizePreview(card.preview?.lines ?? []), targets: card.preview?.nodeIds ?? [] })
  // 历史里的修改记录：按保存的命令和回执显示改了什么、是否应用；最近一次已应用的修改仍可撤销。
  const recordOf = (call: AgentCall): ChangeRecordView => {
    const outcome = outcomes.get(call.id), summary = summarizePreview(commandLines(call.arguments?.commands, recordTitle))
    return { callId: call.id, summary, status: recordStatusText(outcome), state: outcome?.state ?? 'none', undoable: lastApplied?.card.call.id === call.id && outcome?.state !== 'undone', failure: outcome?.state === 'failed' ? outcome.error : '' }
  }
  // 本轮结束后，工具卡片并入服务器保存的那条助手消息，显示在最终回答之前；尚未保存的卡片留在末尾的实时区域。
  const cardOf = new Map(cards.map(card => [card.call.id, card]))
  const rows = conversationRows(visibleMessages).map(row => {
    if (row.kind !== 'assistant') return row
    const calls = row.message.calls ?? [], isRecord = (call: AgentCall) => call.name === 'canvas.apply_commands' && !cardOf.get(call.id)?.preview && cardOf.get(call.id)?.status !== 'failed'
    return { ...row,
      steps: calls.filter(call => !isRecord(call) && !cardOf.get(call.id)?.preview).map(call => stepOf(call, cardOf.get(call.id), outcomes.get(call.id))),
      previews: calls.flatMap(call => { const card = cardOf.get(call.id); return card?.preview ? [previewOf(card)] : [] }),
      records: calls.filter(isRecord).map(recordOf) }
  })
  // 实时区域按到达顺序分段：文字、步骤与预览、文字……
  const liveView = liveSegments(live).map(segment => segment.kind === 'text' ? segment : { kind: 'calls' as const, key: segment.key,
    steps: segment.ids.flatMap(id => { const card = cardOf.get(id); return card && !card.preview ? [stepOf(card.call, card)] : [] }),
    previews: segment.ids.flatMap(id => { const card = cardOf.get(id); return card?.preview ? [previewOf(card)] : [] }) })
  const thinking = busy && !writing
  // 空对话：按时段问候（带昵称），问候语与输入框居中，示例显示在输入框下方。
  const isEmpty = !thread?.messages.length && !busy
  const greetingName = account.available && !account.viewOnly && account.name !== '我的账户' ? `，${account.name}` : ''
  const greeting = `${hour < 6 ? '夜深了' : hour < 11 ? '早上好' : hour < 13 ? '中午好' : hour < 18 ? '下午好' : '晚上好'}${greetingName}`
  const modeLabel = mode === 'operate' ? '操作画布' : '问答'
  const operateHint = registration.readOnlyReason || (canOperate ? '修改前先给出预览，确认后才应用' : '当前模型不支持工具调用，只能问答')
  function pickMode(next: string) { setMode(next); modeMenu.close(true) }
  function toggleContextFromMenu() { setContext(value => !value); plusMenu.close(true) }
  // “引用画布任务”：在输入末尾插入 @，打开 @ 引用菜单。
  function insertMention() { setInput(value => value + (value && !/\s$/.test(value) ? ' @' : '@')); setMentionClosed(null); plusMenu.close(); requestAnimationFrame(() => inputEl.current?.focus()) }
  function openRowMenu(id: string, el: HTMLButtonElement) { if (rowPop.open && rowMenuId === id) { rowPop.close(); return } setRowMenuId(id); rowPop.setTrigger(el); rowPop.show() }
  function rowAction(action: () => void) { rowPop.close(); action() }
  const canLocate = !!registration.locate
  function hoverPreview(ids: string[] | null) { source.current.highlight?.(ids?.length ? ids : null) }
  function locatePreview(ids: string[]) { if (ids.length) source.current.locate?.(ids, panel.current?.getBoundingClientRect()) }
  const threadTitle = thread?.title?.trim() || (thread?.messages.length ? '当前对话' : '新对话')
  // 对话列表：无搜索时分“当前画布 / 其他画布”；搜索时显示结果（正文结果到达前先按标题筛选）。
  const query = threadQuery.trim(), allThreads = threads ?? []
  const groups = groupThreads(allThreads, currentCanvas), threadLimit = catalog?.threadLimit ?? 100
  const threadView = { loaded: threads !== null, query: threadQuery, searching: !!query && searchResults?.query !== query,
    results: query ? searchResults?.query === query ? searchResults.list : filterThreadsByTitle(allThreads, query) : null,
    current: groups.current, other: groups.other, count: allThreads.length, limit: threadLimit, nearLimit: allThreads.length >= threadLimit - 10, currentCanvas }
  // 费用明细从“···”菜单打开：先收起菜单，再只读读取诊断。
  function openBilling() { setMenuOpen(false); billing.show() }
  // 左栏（含底部账户区）隐藏时，从“···”菜单进入设置页，仍可切到个人信息与我的模型。
  function openSettings() { setMenuOpen(false); account.showSettings() }
  const modelTitle = chosenModel ? [modelLabel(chosenModel), chosenModel.priceDescription?.detail, personalModel ? PERSONAL_HINT : ''].filter(Boolean).join('。') : '请选择文本模型'
  return { account, resetAccountLayout, billing, showBilling: !!thread && !isAdminView(), openBilling, openSettings, opened, docked, setDocked, edges: docked ? [] : FLOAT_EDGES, resetPlace, sidebarOpen, toggleSidebar, sidebar: { width: sidebarWidth, min: SIDEBAR_MIN, max: SIDEBAR_MAX }, resizeSidebar, sidebarByKey, resetSidebarWidth, startDrag, moveByKey, resizeByKey, continueTurn, toggle, close, examples, isEmpty, greeting, modeLabel, operateHint, pickMode, plusMenu, modeMenu, rowPop, rowMenuId, openRowMenu, rowAction, toggleContextFromMenu, insertMention, canMention: !!registration.mentions, liveView, rows, thinking, openStep, toggleStep, canLocate, hoverPreview, locatePreview, threadTitle, modelName: chosenModel?.name ?? '', modelTitle, myModels, personalModel, modelMenu, modelMenuView: menuView, canManageModels, historyOpen, toggleHistory, closeHistory, catalog, model, setModel:selectModel, thread, threads, history, openThread, reset, input, setInput, busy, notice: shownNotice, noticeContinue, noticeNew, noticeDismissible, dismissNotice, foreignInfo, openOriginCanvas, mode, setMode, context, setContext, cards, canSend, noBalance, composerHint, hintWarn, costWarn, send, stop, decide, undo, repreview, onKey,onPanelKey, resize, mentions,mentionItems, mentionActive, pickMention, setMentionActive,costLabel,costShort,sendTitle,tokens,launcherHidden,menuOpen,setMenuOpen,hideLauncher,showLauncher,canOperate,pendingConfirmation,visibleMessages,
    showJump, jumpToLatest, onMessagesScroll, threadView, threadQuery, changeThreadQuery, searchKey, renaming, startRename, setRenameTitle, commitRename, renameKey, confirmDelete, askDelete, cancelDelete, removeThread, canvasLabel: threadCanvasLabel,
    setPanel: (el: HTMLElement | null) => { panel.current = el; if (el) applyGeometry(el) }, setMessages: (el: HTMLDivElement | null) => { messages.current = el }, setInputEl: (el: HTMLTextAreaElement | null) => { inputEl.current = el } }
}
export type AgentSession = ReturnType<typeof useAgentSession>
