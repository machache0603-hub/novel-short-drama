import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { agentCatalog, agentToolResult, createAgentThread, deleteAgentThread, getAgentThread, listAgentThreads, stopAgent, streamAgent, type AgentCatalog, type AgentEvent, type AgentThread } from '../../../api/agent'
import { isAdminView } from '../../../utils/adminView'
import { agentExamples, isPreview, modelLabel, type AgentRegistration, type ToolCard } from './types'
import { stepView, toolResultSummary } from './steps'
import { AGENT_OPEN_EVENT } from './agentEvents'
import { cardStatusText, summarizePreview } from './preview'
import { arrowDelta, clampDock, clampFloatPosition, clampSidebar, parseDockWidth, parseFloatPlace, parseSidebarWidth, resizeFloat, FLOAT_EDGES, SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN, type FloatPlace, type ResizeEdge } from './panelGeometry'
import { conversationRows, endsInterrupted, CONTINUE_PROMPT } from './conversation'

const DOCKED_KEY = 'mojian-agent-docked', DOCK_WIDTH_KEY = 'mojian-agent-dock-width', FLOAT_KEY = 'mojian-agent-float', SIDEBAR_KEY = 'mojian-agent-sidebar', SIDEBAR_WIDTH_KEY = 'mojian-agent-sidebar-width'
const viewport = () => ({ width: window.innerWidth, height: window.innerHeight })
const narrowScreen = () => window.matchMedia('(max-width:719px)').matches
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
  const [catalog, setCatalog] = useState<AgentCatalog | null>(null), [model, setModel] = useState('')
  const [thread, setThread] = useState<AgentThread | null>(null), [threads, setThreads] = useState<AgentThread[] | null>(null), [historyOpen, setHistoryOpen] = useState(false)
  const [input, setInput] = useState(''), [answer, setAnswer] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [mode, setMode] = useState('ask'), [context, setContext] = useState(true), [cards, setCards] = useState<ToolCard[]>([])
  const [available, setAvailable] = useState<number | null>(null), [mentionActive, setMentionActive] = useState(0), [openStep, setOpenStep] = useState<string | null>(null)
  const source = useRef(registration), active = useRef<{ controller: AbortController; threadId: string; scope: string } | null>(null)
  const panel = useRef<HTMLElement | null>(null), messages = useRef<HTMLDivElement | null>(null), inputEl = useRef<HTMLTextAreaElement | null>(null)
  useLayoutEffect(() => { source.current = registration }, [registration])
  const load = useCallback(async () => {
    try {
      const next=await agentCatalog(source.current.page, 'operate')
      setCatalog(next); setModel(previous => next.models.some(item => item.ref === previous) ? previous : next.models.some(item => item.ref === next.defaultModel) ? next.defaultModel : next.models[0]?.ref || '')
      setAvailable(next.available === undefined ? null : Number(next.available))
    } catch (e) { setError(e instanceof Error ? e.message : '助手加载失败') }
  }, [])
  const toggle = useCallback(() => { setOpened(value => !value); void load() }, [load])
  const open = useCallback(() => { setOpened(true); void load() }, [load])
  function setDocked(value: boolean) { setDockedState(value); writePreference(DOCKED_KEY, value ? '1' : null) }
  const close = useCallback(() => setOpened(false), [])
  function hideLauncher(){setLauncherHidden(true);setMenuOpen(false);try{localStorage.setItem('mojian-agent-launcher-hidden','1')}catch{/* 偏好保存失败不影响对话 */}}
  function showLauncher(){setLauncherHidden(false);setMenuOpen(false);try{localStorage.removeItem('mojian-agent-launcher-hidden')}catch{/* 偏好保存失败不影响对话 */}}
  useEffect(() => {
    function key(event: globalThis.KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'j') { event.preventDefault(); toggle() }
      if (event.key === 'Escape') { setOpened(false) }
    }
    window.addEventListener('keydown', key)
    window.addEventListener(AGENT_OPEN_EVENT, open)
    return () => { window.removeEventListener('keydown', key); window.removeEventListener(AGENT_OPEN_EVENT, open); active.current?.controller.abort() }
  }, [toggle, open])
  useEffect(() => { if (opened) inputEl.current?.focus(); else source.current.highlight?.(null) }, [opened])
  useEffect(()=>{
    if(!opened)return
    let alive=true,fetching=false
    const controller=new AbortController()
    // 打开时刷新对话列表（浮动窗口左侧常驻显示）；读取失败保留旧列表。
    void listAgentThreads().then(list=>{if(alive)setThreads(list)}).catch(()=>{/* 历史入口可重试 */})
    const refresh=async()=>{if(!alive||fetching||document.hidden)return;fetching=true;try{const next=await agentCatalog(source.current.page,'ask',controller.signal);if(alive)setAvailable(next.available===undefined?null:Number(next.available))}catch{/* 暂时读不到余额时由服务端预留门闸继续保护 */}finally{fetching=false}}
    const timer=window.setInterval(()=>{void refresh()},4000);window.addEventListener('focus',refresh)
    return()=>{alive=false;controller.abort();window.clearInterval(timer);window.removeEventListener('focus',refresh)}
  },[opened])
  useEffect(()=>{if(!menuOpen)return;const outside=(event:globalThis.PointerEvent)=>{if(!(event.target instanceof Element)||!event.target.closest('[data-agent-menu]'))setMenuOpen(false)};document.addEventListener('pointerdown',outside);return()=>document.removeEventListener('pointerdown',outside)},[menuOpen])
  useEffect(()=>{if(!historyOpen)return;const outside=(event:globalThis.PointerEvent)=>{if(!(event.target instanceof Element)||!event.target.closest('[data-agent-history]'))setHistoryOpen(false)};document.addEventListener('pointerdown',outside);return()=>document.removeEventListener('pointerdown',outside)},[historyOpen])
  useEffect(() => { messages.current?.scrollTo({ top: messages.current.scrollHeight, behavior: 'instant' }) }, [answer, cards, thread])
  // 画布切换撤销未执行的浏览器调用，保留服务器已保存的消息。
  useEffect(() => { const current = active.current; if (current && current.scope !== registration.scope) current.controller.abort() }, [registration.scope])
  const reset = () => { if (busy) return; source.current.highlight?.(null); setThread(null); setCards([]); setAnswer(''); setError(''); setHistoryOpen(false); setContext(true) }
  async function history() { try { setThreads(await listAgentThreads()) } catch (e) { setError(String(e)) } }
  async function refreshThreads() { try { setThreads(await listAgentThreads()) } catch { /* 列表刷新失败不影响对话 */ } }
  function toggleHistory() { if (historyOpen) setHistoryOpen(false); else { setHistoryOpen(true); void history() } }
  function closeHistory() { setHistoryOpen(false) }
  async function openThread(id: string) { if (busy) return; try { const thread=await getAgentThread(id);setThread(thread);setError(endsInterrupted(thread.messages)?'上一轮已中断，可点击继续':''); setCards([]); setHistoryOpen(false) } catch (e) { setError(String(e)) } }
  async function removeThread(id: string) { if (busy) return; try { await deleteAgentThread(id); if (thread?.id === id) reset(); await history() } catch (e) { setError(String(e)) } }
  async function receive(event: AgentEvent, session: NonNullable<typeof active.current>) {
    if (active.current !== session || session.controller.signal.aborted) return
    if (event.type === 'text_delta') setAnswer(value => value + (event.text ?? ''))
    if (event.type === 'error') setError(event.text || '本轮未完成')
    if (event.type === 'done' && event.thread) { setThread(event.thread); setAnswer('') }
    if (event.type === 'tool_result') setCards(value => value.map(card => card.call.id === event.text && card.status === 'running' ? { ...card, status: 'done' } : card))
    if (event.type !== 'tool_call' || !event.call || !event.runId) return
    const call = event.call, runId = event.runId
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
    } catch (e) { if (active.current === session) { setError(e instanceof Error ? e.message : '工具执行失败'); await agentToolResult(session.threadId, runId, call.id, { error: '工具未执行，请核对当前页面与参数' }).catch(() => {}) } }
  }
  const chosenModel = catalog?.models.find(item => item.ref === model)
  const modelOptions = catalog?.models.map(item => ({ ref: item.ref, name: modelLabel(item) })) ?? []
  const canOperate=!registration.readOnlyReason&&!!chosenModel?.capabilities.tools
  const pendingConfirmation=cards.some(card=>card.status==='preview')
  const visibleMessages=thread?.messages.filter(message=>message.role!=='tool')??[]
  function selectModel(ref:string) { setModel(ref);if(!catalog?.models.find(item=>item.ref===ref)?.capabilities.tools)setMode('ask') }
  const noBalance = chosenModel?.source !== 'user' && available !== null && available <= 0
  const canSend = !!model && !!input.trim() && !busy && !noBalance
  async function send(content = input) {
    if (busy || active.current || !model || !content.trim() || noBalance) return
    source.current.highlight?.(null)
    setBusy(true); setError(''); setAnswer(''); setInput(''); setCards([]); setHistoryOpen(false); setOpenStep(null)
    const target = source.current, session = { controller: new AbortController(), threadId: '', scope: target.scope }
    active.current = session
    try {
      const current = thread ?? await createAgentThread(isAdminView() ? '' : target.canvasId)
      if (session.controller.signal.aborted || source.current.scope !== session.scope) throw new Error('对话创建期间已停止或切换画布')
      session.threadId = current.id
      setThread({ ...current, messages: [...current.messages, { id: crypto.randomUUID(), role: 'user', content }] })
      const docs = !chosenModel?.capabilities.tools ? { sections: (await import('../../../pages/docs/logic/docsSearch')).searchDocs(content) } : undefined
      if (session.controller.signal.aborted || source.current.scope !== session.scope) throw new Error('对话已停止或画布已切换')
      await streamAgent(current.id, { content, model, page: target.page, mode: target.readOnlyReason ? 'ask' : mode, canvasId: isAdminView() ? '' : target.canvasId, readOnly: !!target.readOnlyReason, context: context ? target.summarize() : undefined, docs }, session.controller.signal, event => { void receive(event, session) })
    } catch (e) { setError(session.controller.signal.aborted ? '本轮已中断，未执行的工具已作废；已应用的修改保留' : e instanceof Error ? e.message : '本轮已中断，可以继续') }
    finally { if (active.current === session) active.current = null; setBusy(false); setCards(value => value.map(card => card.status === 'preview' || card.status === 'running' ? { ...card, status: 'expired' } : card)); void load(); void refreshThreads() }
  }
  async function stop() { const current = active.current; if (!current) return; current.controller.abort();setCards(value=>value.map(card=>card.status==='preview'||card.status==='running'?{...card,status:'expired'}:card));if(!current.threadId)return;try { await stopAgent(current.threadId) } catch { setError('本轮已停止等待，请重新加载核对已保存的消息') } }
  async function decide(callId: string, apply: boolean) {
    const current = active.current, card = cards.find(item => item.call.id === callId)
    if (!current || current.controller.signal.aborted || !card || card.status !== 'preview' || !card.preview || current.scope !== source.current.scope) return
    if (apply && card.preview.destructiveCount > 10 && !card.secondConfirm) { setCards(value => value.map(item => item === card ? { ...item, secondConfirm: true } : item)); return }
    setCards(value => value.map(item => item === card ? { ...item, status: apply ? 'running' : 'cancelled' } : item))
    let result: { undoId?: string; cancelled?: boolean }
    try {
      result = apply ? await card.preview.apply(!!card.secondConfirm) : { cancelled: true }
      setCards(value => value.map(item => item.call.id === callId ? { ...item, status: apply ? 'applied' : 'cancelled', undoId: 'undoId' in result ? result.undoId : undefined } : item))
    } catch (e) { setError(e instanceof Error ? e.message : '操作未应用'); await agentToolResult(current.threadId, card.runId, callId, { error: '操作未应用' }).catch(() => {}); return }
    try { await agentToolResult(current.threadId, card.runId, callId, result) }
    catch { setError(apply ? '修改已应用，助手未收到回执。请先核对画布；可停止本轮或撤销。' : '操作已取消，回传未完成。可停止本轮后继续。') }
  }
  function undo(callId: string) { const card = cards.find(item => item.call.id === callId); if (!card?.undoId) return; try { card.preview?.undo(card.undoId); setCards(value => value.map(item => item === card ? { ...item, status: 'undone', undoId: undefined } : item)) } catch (e) { setError(String(e)) } }
  const mentionQuery = /@([^@\n]*)$/.exec(input)?.[1]
  const mentions = mentionQuery === undefined ? [] : (registration.mentions?.() ?? []).filter(item => item.title.includes(mentionQuery) || item.id.includes(mentionQuery)).slice(0, 12)
  function pickMention(index: number) { const item = mentions[index]; if (item) setInput(value => value.replace(/@[^@\n]*$/, `@${item.title}(${item.id}) `)); inputEl.current?.focus() }
  function onKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    event.stopPropagation(); if (event.nativeEvent.isComposing) return
    if(event.key==='Tab'){onPanelKey(event);return}
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='j'){event.preventDefault();toggle();return}
    if(event.key==='Escape'){event.preventDefault();close();return}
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
    const follow = (e: globalThis.PointerEvent) => moveTo(el, rect, rect.left + e.clientX - start.x, rect.top + e.clientY - start.y)
    el.dataset.dragging = 'true'
    track(follow, e => { follow(e); delete el.dataset.dragging; savePlace() })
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
  function onPanelKey(event:KeyboardEvent<HTMLElement>){
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();return}
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='j'){event.preventDefault();event.stopPropagation();toggle();return}
    if(event.key!=='Tab'||!narrowScreen())return
    const items=Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href]')??[]).filter(item=>item.getClientRects().length>0),first=items[0],last=items.at(-1)
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus()}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus()}
  }
  const costLabel=`${isAdminView()?'管理员本人费用 · ':''}本次对话 ¥${((thread?.costMicros??0)/1000000).toFixed(6)}${thread?.pending?'（含待核对预留）':''}`
  const mentionItems=mentions.map(item=>({assetId:item.id,name:item.title,kind:'任务',thumb:'',source:'画布'}))
  const examples = agentExamples(mode, registration.selectionCount ?? 0)
  // 读取类工具显示为一行步骤，点击展开参数与结果；只为展开的那一项读取任务名称。
  const titleOf = (id: string) => { const title = registration.mentions?.().find(item => item.id === id)?.title; return title ? `「${title}」` : id }
  const noTitles = (id: string) => id
  const stepOf = (call: ToolCard['call'], card?: ToolCard) => stepView(call.id, call, card?.status === 'running' ? 'running' : card?.status === 'expired' ? 'expired' : 'done', call.id === openStep ? titleOf : noTitles, card?.result)
  function toggleStep(key: string) { setOpenStep(value => value === key ? null : key) }
  // 修改预览显示为可确认的卡片；涉及的已有任务可高亮和定位（只改视图）。
  const previewOf = (card: ToolCard) => ({ card, status: cardStatusText(card), summary: summarizePreview(card.preview?.lines ?? []), targets: card.preview?.nodeIds ?? [] })
  // 本轮结束后，工具卡片并入服务器保存的那条助手消息，显示在最终回答之前；尚未保存的卡片留在末尾的实时区域。
  const cardOf = new Map(cards.map(card => [card.call.id, card]))
  const saved = new Set(visibleMessages.flatMap(message => (message.calls ?? []).map(call => call.id)))
  const rows = conversationRows(visibleMessages).map(row => {
    if (row.kind !== 'assistant') return row
    const calls = row.message.calls ?? []
    return { ...row, steps: calls.filter(call => !cardOf.get(call.id)?.preview).map(call => stepOf(call, cardOf.get(call.id))), previews: calls.flatMap(call => { const card = cardOf.get(call.id); return card?.preview ? [previewOf(card)] : [] }) }
  })
  const steps = cards.filter(card => !saved.has(card.call.id) && !card.preview).map(card => stepOf(card.call, card))
  const previews = cards.filter(card => !saved.has(card.call.id) && card.preview).map(previewOf)
  const canLocate = !!registration.locate
  function hoverPreview(ids: string[] | null) { source.current.highlight?.(ids?.length ? ids : null) }
  function locatePreview(ids: string[]) { if (ids.length) source.current.locate?.(ids, panel.current?.getBoundingClientRect()) }
  const threadTitle = thread?.title?.trim() || (thread?.messages.length ? '当前对话' : '新对话')
  return { opened, docked, setDocked, edges: docked ? [] : FLOAT_EDGES, resetPlace, sidebarOpen, toggleSidebar, sidebar: { width: sidebarWidth, min: SIDEBAR_MIN, max: SIDEBAR_MAX }, resizeSidebar, sidebarByKey, resetSidebarWidth, startDrag, moveByKey, resizeByKey, continueTurn, toggle, close, examples, steps, previews, rows, openStep, toggleStep, canLocate, hoverPreview, locatePreview, threadTitle, modelName: chosenModel?.name ?? '', modelTitle: chosenModel ? modelLabel(chosenModel) : '请选择文本模型', historyOpen, toggleHistory, closeHistory, catalog, model, modelOptions, setModel:selectModel, thread, threads, history, openThread, removeThread, reset, input, setInput, answer, busy, error, mode, setMode, context, setContext, cards, canSend, noBalance, send, stop, decide, undo, onKey,onPanelKey, resize, mentions,mentionItems, mentionActive, pickMention, setMentionActive,costLabel,launcherHidden,menuOpen,setMenuOpen,hideLauncher,showLauncher,canOperate,pendingConfirmation,visibleMessages,
    setPanel: (el: HTMLElement | null) => { panel.current = el; if (el) applyGeometry(el) }, setMessages: (el: HTMLDivElement | null) => { messages.current = el }, setInputEl: (el: HTMLTextAreaElement | null) => { inputEl.current = el } }
}
export type AgentSession = ReturnType<typeof useAgentSession>
