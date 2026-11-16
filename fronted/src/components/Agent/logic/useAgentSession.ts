import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { agentCatalog, agentToolResult, createAgentThread, deleteAgentThread, getAgentThread, listAgentThreads, stopAgent, streamAgent, type AgentCatalog, type AgentEvent, type AgentThread } from '../../../api/agent'
import { getWallet } from '../../../api/wallet'
import { isAdminView } from '../../../utils/adminView'
import { isPreview, type AgentRegistration, type ToolCard } from './types'

export function useAgentSession(registration: AgentRegistration) {
  const [opened, setOpened] = useState(false), [docked, setDocked] = useState(false)
  const [catalog, setCatalog] = useState<AgentCatalog | null>(null), [model, setModel] = useState('')
  const [thread, setThread] = useState<AgentThread | null>(null), [threads, setThreads] = useState<AgentThread[] | null>(null)
  const [input, setInput] = useState(''), [answer, setAnswer] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [mode, setMode] = useState('ask'), [context, setContext] = useState(true), [cards, setCards] = useState<ToolCard[]>([])
  const [available, setAvailable] = useState<number | null>(null), [mentionActive, setMentionActive] = useState(0)
  const source = useRef(registration), active = useRef<{ controller: AbortController; threadId: string; scope: string } | null>(null)
  const panel = useRef<HTMLElement | null>(null), messages = useRef<HTMLDivElement | null>(null), inputEl = useRef<HTMLTextAreaElement | null>(null)
  useEffect(() => { source.current = registration }, [registration])
  const load = useCallback(async () => {
    try {
      const [next, wallet] = await Promise.all([agentCatalog(source.current.page, 'operate'), isAdminView() ? Promise.resolve(null) : getWallet()])
      setCatalog(next); setModel(previous => next.models.some(item => item.ref === previous) ? previous : next.defaultModel || next.models[0]?.ref || '')
      setAvailable(wallet ? Number(wallet.available) : null)
    } catch (e) { setError(e instanceof Error ? e.message : '助手加载失败') }
  }, [])
  const toggle = useCallback(() => { setOpened(value => !value); void load() }, [load])
  const close = useCallback(() => setOpened(false), [])
  useEffect(() => {
    function key(event: globalThis.KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'j') { event.preventDefault(); toggle() }
      if (event.key === 'Escape') { setOpened(false) }
    }
    window.addEventListener('keydown', key)
    return () => { window.removeEventListener('keydown', key); active.current?.controller.abort() }
  }, [toggle])
  useEffect(() => { if (opened) inputEl.current?.focus() }, [opened])
  useEffect(() => { messages.current?.scrollTo({ top: messages.current.scrollHeight, behavior: 'instant' }) }, [answer, cards, thread])
  // 画布切换撤销未执行的浏览器调用，保留服务器已保存的消息。
  useEffect(() => { const current = active.current; if (current && current.scope !== registration.scope) current.controller.abort() }, [registration.scope])
  const reset = () => { if (busy) return; setThread(null); setCards([]); setAnswer(''); setError(''); setThreads(null); setContext(true) }
  async function history() { try { setThreads(await listAgentThreads()) } catch (e) { setError(String(e)) } }
  async function openThread(id: string) { if (busy) return; try { setThread(await getAgentThread(id)); setCards([]); setThreads(null) } catch (e) { setError(String(e)) } }
  async function removeThread(id: string) { if (busy) return; try { await deleteAgentThread(id); if (thread?.id === id) reset(); await history() } catch (e) { setError(String(e)) } }
  async function receive(event: AgentEvent, session: NonNullable<typeof active.current>) {
    if (active.current !== session) return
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
      else await agentToolResult(session.threadId, runId, call.id, value)
    } catch (e) { if (active.current === session) { setError(e instanceof Error ? e.message : '工具执行失败'); await agentToolResult(session.threadId, runId, call.id, { error: '工具未执行，请核对当前页面与参数' }).catch(() => {}) } }
  }
  const chosenModel = catalog?.models.find(item => item.ref === model)
  const noBalance = chosenModel?.source !== 'user' && available !== null && available <= 0
  const canSend = !!model && !!input.trim() && !busy && !noBalance && !isAdminView()
  async function send(content = input) {
    if (busy || !model || !content.trim() || noBalance || isAdminView()) return
    setBusy(true); setError(''); setAnswer(''); setInput(''); setCards([]); setThreads(null)
    let session: NonNullable<typeof active.current> | null = null
    try {
      const target = source.current, current = thread ?? await createAgentThread(target.canvasId)
      setThread({ ...current, messages: [...current.messages, { id: crypto.randomUUID(), role: 'user', content }] })
      session = { controller: new AbortController(), threadId: current.id, scope: target.scope }; active.current = session
      const docs = !chosenModel?.capabilities.tools ? { sections: (await import('../../../pages/docs/logic/docsSearch')).searchDocs(content) } : undefined
      await streamAgent(current.id, { content, model, page: target.page, mode: target.readOnlyReason ? 'ask' : mode, canvasId: target.canvasId, readOnly: !!target.readOnlyReason, context: context ? target.summarize() : undefined, docs }, session.controller.signal, event => { if (session) void receive(event, session) })
    } catch (e) { setError(e instanceof Error ? e.message : '本轮已中断，可以继续') }
    finally { active.current = null; setBusy(false); setCards(value => value.map(card => card.status === 'preview' || card.status === 'running' ? { ...card, status: 'expired' } : card)); void load() }
  }
  async function stop() { const current = active.current; if (!current) return; try { await stopAgent(current.threadId) } finally { current.controller.abort() } }
  async function decide(callId: string, apply: boolean) {
    const current = active.current, card = cards.find(item => item.call.id === callId)
    if (!current || !card || card.status !== 'preview' || !card.preview || current.scope !== source.current.scope) return
    if (apply && card.preview.destructiveCount > 10 && !card.secondConfirm) { setCards(value => value.map(item => item === card ? { ...item, secondConfirm: true } : item)); return }
    setCards(value => value.map(item => item === card ? { ...item, status: apply ? 'running' : 'cancelled' } : item))
    try {
      const result = apply ? await card.preview.apply(!!card.secondConfirm) : { cancelled: true }
      setCards(value => value.map(item => item.call.id === callId ? { ...item, status: apply ? 'applied' : 'cancelled', undoId: 'undoId' in result ? result.undoId : undefined } : item))
      await agentToolResult(current.threadId, card.runId, callId, result)
    } catch (e) { setError(e instanceof Error ? e.message : '操作未应用'); await agentToolResult(current.threadId, card.runId, callId, { error: '操作未应用' }).catch(() => {}) }
  }
  function undo(callId: string) { const card = cards.find(item => item.call.id === callId); if (!card?.undoId) return; try { card.preview?.undo(card.undoId); setCards(value => value.map(item => item === card ? { ...item, status: 'done', undoId: undefined } : item)) } catch (e) { setError(String(e)) } }
  const mentionQuery = /@([^@\n]*)$/.exec(input)?.[1]
  const mentions = mentionQuery === undefined ? [] : (registration.mentions?.() ?? []).filter(item => item.title.includes(mentionQuery) || item.id.includes(mentionQuery)).slice(0, 12)
  function pickMention(index: number) { const item = mentions[index]; if (item) setInput(value => value.replace(/@[^@\n]*$/, `@${item.title}(${item.id}) `)); inputEl.current?.focus() }
  function onKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    event.stopPropagation(); if (event.nativeEvent.isComposing) return
    if (mentions.length && ['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) { event.preventDefault(); if (event.key === 'Enter') pickMention(mentionActive % mentions.length); else setMentionActive(value => (value + (event.key === 'ArrowDown' ? 1 : mentions.length - 1)) % mentions.length); return }
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send() }
  }
  function resize(event: PointerEvent<HTMLButtonElement>) {
    event.preventDefault(); const el = panel.current; if (!el) return; const rect = el.getBoundingClientRect(), start = { x: event.clientX, y: event.clientY }
    function move(e: globalThis.PointerEvent) { el!.style.setProperty('--agent-width', `${Math.max(340, Math.min(window.innerWidth - 32, rect.width + start.x - e.clientX))}px`); el!.style.setProperty('--agent-height', `${Math.max(380, Math.min(window.innerHeight - 80, rect.height + start.y - e.clientY))}px`) }
    function end() { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end, { once: true })
  }
  return { opened, docked, setDocked, toggle, close, catalog, model, setModel, thread, threads, history, openThread, removeThread, reset, input, setInput, answer, busy, error, mode, setMode, context, setContext, cards, canSend, noBalance, send, stop, decide, undo, onKey, resize, mentions, mentionActive, pickMention, setMentionActive,
    setPanel: (el: HTMLElement | null) => { panel.current = el }, setMessages: (el: HTMLDivElement | null) => { messages.current = el }, setInputEl: (el: HTMLTextAreaElement | null) => { inputEl.current = el } }
}
