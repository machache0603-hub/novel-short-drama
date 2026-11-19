import { useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { agentCatalog, estimateReferenceMatch, matchReferencesWithAgent, type AgentCatalog, type ReferenceMatchEstimate } from '../../../api/agent'
import type { ReferenceMatchPlan } from './referenceMatch'
import { aiMatchRows, applyAiSuggestions, buildAiMatchRequest, formatYuan } from './referenceAiMatch'

const MODEL_KEY = 'mojian-reference-ai-model', VISION_KEY = 'mojian-reference-ai-vision'
function readPreference(key: string) { try { return localStorage.getItem(key) } catch { return null } }
function writePreference(key: string, value: string) { try { localStorage.setItem(key, value) } catch { /* 浏览器禁止存储时只影响下次默认值 */ } }
const message = (cause: unknown, fallback: string) => cause instanceof Error && cause.message ? cause.message : fallback

// 核对窗口里的「AI 智能匹配」：模型目录与计费沿用智能助手；结果只预选，仍需点确认。
export function useReferenceAiMatch(plan: ReferenceMatchPlan | null, setPlan: Dispatch<SetStateAction<ReferenceMatchPlan | null>>, canvasId: string, blocked: boolean) {
  const [open, setOpen] = useState(false)
  const [catalog, setCatalog] = useState<AgentCatalog | null>(null)
  const [model, setModel] = useState('')
  const [vision, setVision] = useState(false)
  const [estimate, setEstimate] = useState<ReferenceMatchEstimate | null>(null)
  const [estimating, setEstimating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [summary, setSummary] = useState('')
  const session = useRef(0)
  const estimateCall = useRef<AbortController | null>(null)
  const runCall = useRef<AbortController | null>(null)
  const rowCount = plan ? aiMatchRows(plan).length : 0
  const chosen = catalog?.models.find(item => item.ref === model)

  function quote(current: ReferenceMatchPlan | null, ref: string, withImages: boolean) {
    estimateCall.current?.abort()
    if (!current || !ref || !aiMatchRows(current).length || !canvasId) { setEstimate(null); setEstimating(false); return }
    const controller = new AbortController(), token = session.current
    estimateCall.current = controller
    setEstimating(true)
    estimateReferenceMatch(buildAiMatchRequest(current, canvasId, ref, withImages).request, controller.signal)
      .then(value => { if (token === session.current && !controller.signal.aborted) { setEstimate(value); setError('') } })
      .catch(cause => { if (token === session.current && !controller.signal.aborted) { setEstimate(null); setError(message(cause, '无法估算费用')) } })
      .finally(() => { if (estimateCall.current === controller) { estimateCall.current = null; setEstimating(false) } })
  }
  async function loadCatalog(current: ReferenceMatchPlan | null) {
    const token = session.current
    try {
      const next = await agentCatalog('storyboard-flow', 'ask')
      if (token !== session.current) return
      const saved = readPreference(MODEL_KEY)
      const ref = next.models.some(item => item.ref === saved) ? saved! : next.models.some(item => item.ref === next.defaultModel) ? next.defaultModel : next.models[0]?.ref ?? ''
      const withImages = readPreference(VISION_KEY) === '1' && !!next.models.find(item => item.ref === ref)?.capabilities.vision
      setCatalog(next); setModel(ref); setVision(withImages)
      if (!next.models.length) { setError('当前没有可用的助手模型，请联系管理员或在智能助手中添加我的模型'); return }
      quote(current, ref, withImages)
    } catch (cause) { if (token === session.current) setError(message(cause, '读取模型失败')) }
  }
  function toggle() {
    if (open) { setOpen(false); return }
    setOpen(true); setError(''); setSummary('')
    if (catalog) quote(plan, model, vision)
    else void loadCatalog(plan)
  }
  function changeModel(ref: string) {
    const supports = !!catalog?.models.find(item => item.ref === ref)?.capabilities.vision
    const withImages = vision && supports
    setModel(ref); setVision(withImages); writePreference(MODEL_KEY, ref)
    quote(plan, ref, withImages)
  }
  function toggleVision(checked: boolean) {
    setVision(checked); writePreference(VISION_KEY, checked ? '1' : '0')
    quote(plan, model, checked)
  }
  async function run() {
    if (!plan || !model || busy || blocked) return
    const payload = buildAiMatchRequest(plan, canvasId, model, vision)
    if (!payload.request.rows.length) return
    const controller = new AbortController(), token = session.current
    runCall.current = controller
    setBusy(true); setError(''); setSummary('')
    try {
      const result = await matchReferencesWithAgent(payload.request, controller.signal)
      if (token !== session.current || controller.signal.aborted) return
      const cost = result.personal ? '我的模型，不扣本站余额' : `本次费用 ${formatYuan(result.costMicros)}${result.pending ? '（待核对）' : ''}`
      if (result.invalid) { setError(`模型返回的内容无法识别，可换个模型重试 · ${cost}`); return }
      const counted = applyAiSuggestions(plan, payload, result)
      // 等待期间用户可能又改了条目：在最新计划上应用，已手动选择的条目不会被覆盖。
      setPlan(previous => previous && applyAiSuggestions(previous, payload, result).plan)
      setSummary(`AI 已预选 ${counted.selected} 项${counted.empty ? `，${counted.empty} 项未找到合适图片` : ''}${result.imagesSent ? `（识别了 ${result.imagesSent} 张图片）` : ''} · ${cost}。请逐项核对后再确认。`)
    } catch (cause) { if (token === session.current && !controller.signal.aborted) setError(message(cause, 'AI 匹配失败')) }
    finally { if (runCall.current === controller) { runCall.current = null; setBusy(false) } }
  }
  // 关闭或重新打开核对窗口：作废进行中的报价和匹配，迟到的结果不会写进新的核对计划。
  function reset() {
    session.current++
    estimateCall.current?.abort(); runCall.current?.abort()
    estimateCall.current = null; runCall.current = null
    setOpen(false); setBusy(false); setEstimating(false); setEstimate(null); setError(''); setSummary('')
  }
  const visionSupported = !!chosen?.capabilities.vision
  const estimateText = estimating ? '正在估算费用…' : !estimate ? '' : estimate.personal ? '我的模型 · 不扣本站余额' : estimate.free ? '本站免费'
    : !estimate.known ? '按实际用量结算，暂无法预估' : `预计最多 ${formatYuan(estimate.maxMicros)}${estimate.overReserve ? `，超过单次上限 ${formatYuan(estimate.reserveMicros)}` : ''}`
  return {
    open, toggle, busy, error, summary, rowCount, model, changeModel, vision, toggleVision, visionSupported, estimateText,
    overReserve: !!estimate?.overReserve, loading: open && !catalog && !error,
    options: (catalog?.models ?? []).map(item => ({ ref: item.ref, name: `${item.name}${item.capabilities.vision ? ' · 可识图' : ''}`, group: item.source === 'user' ? '我的模型' : '网站模型' })),
    canRun: !!model && rowCount > 0 && !busy && !blocked && !estimate?.overReserve && !(vision && !visionSupported),
    run, reset,
  }
}
