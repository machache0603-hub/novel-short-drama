import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { agentCatalog, agentToolResult, createAgentThread, deleteAgentThread, getAgentThread, listAgentThreads, stopAgent, streamAgent, type AgentCatalog, type AgentEvent, type AgentThread } from '../../../api/agent'
import { isAdminView } from '../../../utils/adminView'
import { agentExamples, isPreview, modelLabel, type AgentRegistration, type ToolCard } from './types'
import { stepView, toolResultSummary } from './steps'
import { AGENT_OPEN_EVENT } from './agentEvents'
import { cardStatusText, summarizePreview } from './preview'

const DOCKED_KEY = 'mojian-agent-docked', DOCK_WIDTH_KEY = 'mojian-agent-dock-width'
const clampDock = (value: number) => Math.round(Math.max(360, Math.min(560, value)))
function readPreference(key: string) { try { return typeof window === 'undefined' ? null : localStorage.getItem(key) } catch { return null } }
function writePreference(key: string, value: string | null) { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value) } catch { /* 偏好保存失败不影响对话 */ } }

export function useAgentSession(registration: AgentRegistration) {
  const [opened, setOpened] = useState(false), [docked, setDockedState] = useState(() => readPreference(DOCKED_KEY) === '1')
  const [dockWidth, setDockWidth] = useState(() => { const saved = Number(readPreference(DOCK_WIDTH_KEY)); return Number.isFinite(saved) && saved > 0 ? clampDock(saved) : 420 })
  const [launcherHidden,setLauncherHidden]=useState(()=>{try{return typeof window!=='undefined'&&localStorage.getItem('mojian-agent-launcher-hidden')==='1'}catch{return false}}),[menuOpen,setMenuOpen]=useState(false)
  const [catalog, setCatalog] = useState<AgentCatalog | null>(null), [model, setModel] = useState('')
  const [thread, setThread] = useState<AgentThread | null>(null), [threads, setThreads] = useState<AgentThread[] | null>(null)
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
  // 停靠宽度写到根节点，画布区域据此让出右侧空间。
  useEffect(() => {
    const root = document.documentElement
    root.style.setProperty('--agent-dock-width', `${dockWidth}px`)
    return () => { root.style.removeProperty('--agent-dock-width') }
  }, [dockWidth])
  useEffect(() => { if (opened) inputEl.current?.focus(); else source.current.highlight?.(null) }, [opened])
  useEffect(()=>{
    if(!opened)return
    let alive=true,fetching=false
    const controller=new AbortController()
    const refresh=async()=>{if(!alive||fetching||document.hidden)return;fetching=true;try{const next=await agentCatalog(source.current.page,'ask',controller.signal);if(alive)setAvailable(next.available===undefined?null:Number(next.available))}catch{/* 暂时读不到余额时由服务端预留门闸继续保护 */}finally{fetching=false}}
    const timer=window.setInterval(()=>{void refresh()},4000);window.addEventListener('focus',refresh)
    return()=>{alive=false;controller.abort();window.clearInterval(timer);window.removeEventListener('focus',refresh)}
  },[opened])
  useEffect(()=>{if(!menuOpen)return;const outside=(event:globalThis.PointerEvent)=>{if(!(event.target instanceof Element)||!event.target.closest('[data-agent-menu]'))setMenuOpen(false)};document.addEventListener('pointerdown',outside);return()=>document.removeEventListener('pointerdown',outside)},[menuOpen])
  const historyOpen = threads !== null
  useEffect(()=>{if(!historyOpen)return;const outside=(event:globalThis.PointerEvent)=>{if(!(event.target instanceof Element)||!event.target.closest('[data-agent-history]'))setThreads(null)};document.addEventListener('pointerdown',outside);return()=>document.removeEventListener('pointerdown',outside)},[historyOpen])
  useEffect(() => { messages.current?.scrollTo({ top: messages.current.scrollHeight, behavior: 'instant' }) }, [answer, cards, thread])
  // 画布切换撤销未执行的浏览器调用，保留服务器已保存的消息。
  useEffect(() => { const current = active.current; if (current && current.scope !== registration.scope) current.controller.abort() }, [registration.scope])
  const reset = () => { if (busy) return; source.current.highlight?.(null); setThread(null); setCards([]); setAnswer(''); setError(''); setThreads(null); setContext(true) }
  async function history() { try { setThreads(await listAgentThreads()) } catch (e) { setError(String(e)) } }
  function toggleHistory() { if (historyOpen) setThreads(null); else void history() }
  function closeHistory() { setThreads(null) }
  async function openThread(id: string) { if (busy) return; try { const thread=await getAgentThread(id);setThread(thread);setError(thread.messages.some(message=>message.status==='interrupted')?'上一轮已中断，可点击继续':'' ); setCards([]); setThreads(null) } catch (e) { setError(String(e)) } }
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
    setBusy(true); setError(''); setAnswer(''); setInput(''); setCards([]); setThreads(null); setOpenStep(null)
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
    finally { if (active.current === session) active.current = null; setBusy(false); setCards(value => value.map(card => card.status === 'preview' || card.status === 'running' ? { ...card, status: 'expired' } : card)); void load() }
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
  function resize(event: PointerEvent<HTMLButtonElement>) {
    event.preventDefault(); const el = panel.current; if (!el) return; const rect = el.getBoundingClientRect(), start = { x: event.clientX, y: event.clientY }
    if (docked) {
      // 停靠时只调宽度：拖动中直接写变量，松开后保存。
      const root = document.documentElement
      const width = (e: globalThis.PointerEvent) => clampDock(rect.width + start.x - e.clientX)
      const dockMove = (e: globalThis.PointerEvent) => { root.style.setProperty('--agent-dock-width', `${width(e)}px`) }
      const dockEnd = (e: globalThis.PointerEvent) => { window.removeEventListener('pointermove', dockMove); const next = width(e); setDockWidth(next); writePreference(DOCK_WIDTH_KEY, String(next)) }
      window.addEventListener('pointermove', dockMove); window.addEventListener('pointerup', dockEnd, { once: true })
      return
    }
    function move(e: globalThis.PointerEvent) { el!.style.setProperty('--agent-width', `${Math.max(340, Math.min(window.innerWidth - 32, rect.width + start.x - e.clientX))}px`); el!.style.setProperty('--agent-height', `${Math.max(380, Math.min(window.innerHeight - 80, rect.height + start.y - e.clientY))}px`) }
    function end() { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end, { once: true })
  }
  function onPanelKey(event:KeyboardEvent<HTMLElement>){
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();return}
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='j'){event.preventDefault();event.stopPropagation();toggle();return}
    if(event.key!=='Tab'||!window.matchMedia('(max-width:719px)').matches)return
    const items=Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href]')??[]).filter(item=>item.getClientRects().length>0),first=items[0],last=items.at(-1)
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus()}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus()}
  }
  const costLabel=`${isAdminView()?'管理员本人费用 · ':''}本次对话 ¥${((thread?.costMicros??0)/1000000).toFixed(6)}${thread?.pending?'（含待核对预留）':''}`
  const mentionItems=mentions.map(item=>({assetId:item.id,name:item.title,kind:'任务',thumb:'',source:'画布'}))
  const examples = agentExamples(mode, registration.selectionCount ?? 0)
  // 读取类工具显示为一行步骤，点击展开参数与结果；只为展开的那一项读取任务名称。
  const titleOf = (id: string) => { const title = registration.mentions?.().find(item => item.id === id)?.title; return title ? `「${title}」` : id }
  const noTitles = (id: string) => id
  const step = (key: string, call: ToolCard['call'], state: 'running' | 'done' | 'expired', result?: string) => stepView(key, call, state, key === openStep ? titleOf : noTitles, result)
  const steps = cards.filter(card => !card.preview).map(card => step(`live:${card.call.id}`, card.call, card.status === 'running' ? 'running' : card.status === 'expired' ? 'expired' : 'done', card.result))
  const messageViews = visibleMessages.map(message => ({ message, steps: (message.calls ?? []).map(call => step(`${message.id}:${call.id}`, call, 'done')) }))
  function toggleStep(key: string) { setOpenStep(value => value === key ? null : key) }
  // 修改预览显示为可确认的卡片；涉及的已有任务可高亮和定位（只改视图）。
  const previews = cards.filter(card => card.preview).map(card => ({ card, status: cardStatusText(card), summary: summarizePreview(card.preview?.lines ?? []), targets: card.preview?.nodeIds ?? [] }))
  const canLocate = !!registration.locate
  function hoverPreview(ids: string[] | null) { source.current.highlight?.(ids?.length ? ids : null) }
  function locatePreview(ids: string[]) { if (ids.length) source.current.locate?.(ids) }
  const threadTitle = thread?.title?.trim() || (thread?.messages.length ? '当前对话' : '新对话')
  return { opened, docked, setDocked, dockWidth, toggle, close, examples, steps, previews, messageViews, openStep, toggleStep, canLocate, hoverPreview, locatePreview, threadTitle, modelName: chosenModel?.name ?? '', modelTitle: chosenModel ? modelLabel(chosenModel) : '请选择文本模型', historyOpen, toggleHistory, closeHistory, catalog, model, modelOptions, setModel:selectModel, thread, threads, history, openThread, removeThread, reset, input, setInput, answer, busy, error, mode, setMode, context, setContext, cards, canSend, noBalance, send, stop, decide, undo, onKey,onPanelKey, resize, mentions,mentionItems, mentionActive, pickMention, setMentionActive,costLabel,launcherHidden,menuOpen,setMenuOpen,hideLauncher,showLauncher,canOperate,pendingConfirmation,visibleMessages,
    setPanel: (el: HTMLElement | null) => { panel.current = el }, setMessages: (el: HTMLDivElement | null) => { messages.current = el }, setInputEl: (el: HTMLTextAreaElement | null) => { inputEl.current = el } }
}
export type AgentSession = ReturnType<typeof useAgentSession>
