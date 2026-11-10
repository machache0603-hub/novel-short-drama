import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { SyntheticEvent } from 'react'
import { createBatchPromptAnalyzer } from './batchPromptAnalyzer'
import { emptyBatchAnalysis } from './batchPromptRules'
import type { BatchBoundary, BatchRuleMode } from './batchPromptRules'
import { defaultPromptPreferences, type BatchPromptPreferences } from './batchPreferences'

export function useBatchPromptImport(scope: string, active: boolean, onEdit: () => void, preferences?:{value:BatchPromptPreferences;patch:(patch:Partial<BatchPromptPreferences>)=>void}) {
  const [text, updateText] = useState('')
  const [localRules,setLocalRules]=useState(defaultPromptPreferences)
  const {mode,expression,samples,boundary,ignoreCase,normalizeWidth,ignoreMarkdown}=preferences?.value??localRules
  const updateRules=(patch:Partial<BatchPromptPreferences>)=>preferences?preferences.patch(patch):setLocalRules(previous=>({...previous,...patch}))
  const updateMode=(mode:BatchRuleMode)=>updateRules({mode})
  const setExpression=(expression:string)=>updateRules({expression})
  const setSamples=(value:string|((previous:string)=>string))=>updateRules({samples:typeof value==='function'?value(samples):value})
  const setBoundary=(boundary:BatchBoundary)=>updateRules({boundary})
  const setIgnoreCase=(ignoreCase:boolean)=>updateRules({ignoreCase})
  const setNormalizeWidth=(normalizeWidth:boolean)=>updateRules({normalizeWidth})
  const setIgnoreMarkdown=(ignoreMarkdown:boolean)=>updateRules({ignoreMarkdown})
  const [selectedLines, setSelectedLines] = useState(''), [expanded, setExpanded] = useState(-1)
  const request = useMemo(() => ({ text, mode, expression, samples, boundary, ignoreCase, normalizeWidth, ignoreMarkdown }), [text, mode, expression, samples, boundary, ignoreCase, normalizeWidth, ignoreMarkdown])
  const { analyzer } = useMemo(() => ({ scope, analyzer: createBatchPromptAnalyzer(() => new Worker(new URL('./batchPromptRules.worker.ts', import.meta.url), { type: 'module' })) }), [scope])
  const state = useSyncExternalStore(analyzer.subscribe, analyzer.snapshot)
  useEffect(() => {
    if (!active) return
    analyzer.analyze(request)
    return analyzer.cancel
  }, [active, request, analyzer])
  useEffect(() => () => analyzer.dispose(), [analyzer])
  const pending = active && (state.request !== request || state.pending)
  const parsed = state.request === request && !pending ? state.result : emptyBatchAnalysis()
  function setText(value: string) { onEdit(); updateText(value); setSelectedLines(''); setExpanded(-1) }
  function setMode(value: BatchRuleMode) { onEdit(); updateMode(value); if (value === 'infer') setBoundary('heading') }
  function rememberSelection(event: SyntheticEvent<HTMLTextAreaElement>) {
    const el = event.currentTarget
    if (el.selectionStart === el.selectionEnd) { setSelectedLines(''); return }
    const start = el.value.lastIndexOf('\n', el.selectionStart - 1) + 1
    const end = el.value.indexOf('\n', Math.max(el.selectionStart, el.selectionEnd - 1))
    setSelectedLines(el.value.slice(start, end < 0 ? undefined : end))
  }
  function addSamples() {
    if (!selectedLines) return
    setSamples(previous => [...new Set((previous + '\n' + selectedLines).split(/\r?\n/).map(line => line.trim()).filter(Boolean))].join('\n'))
    setMode('infer')
  }
  function editDerived() { if (!pending && parsed.expression) { onEdit(); setExpression(parsed.expression); updateMode('manual') } }
  function preset(kind: 'separator' | 'heading' | 'bracket') {
    onEdit(); updateMode('manual'); setBoundary(kind === 'separator' ? 'separator' : 'heading')
    setExpression(kind === 'separator' ? '===任务===' : kind === 'heading' ? '(?:分镜|镜头|场景)\\s*.+' : '【(?:分镜|镜头|场景)[：:｜|\\s].+】')
  }
  function reset() { setText(''); if(!preferences)updateRules(defaultPromptPreferences()) }
  return {
    text, setText, mode, setMode, expression, setExpression: (value: string) => { onEdit(); setExpression(value) }, samples, setSamples: (value: string) => { onEdit(); setSamples(value) },
    boundary, setBoundary: (value: BatchBoundary) => { onEdit(); setBoundary(value) },
    ignoreCase, setIgnoreCase: (value: boolean) => { onEdit(); setIgnoreCase(value) }, normalizeWidth, setNormalizeWidth: (value: boolean) => { onEdit(); setNormalizeWidth(value) }, ignoreMarkdown, setIgnoreMarkdown: (value: boolean) => { onEdit(); setIgnoreMarkdown(value) },
    parsed, pending, retry: () => analyzer.analyze(request), preset, editDerived, reset,
    selectedLines, rememberSelection, addSamples, expanded, toggleExpanded: (index: number) => setExpanded(previous => previous === index ? -1 : index),
  }
}
export type BatchPromptImport = ReturnType<typeof useBatchPromptImport>
