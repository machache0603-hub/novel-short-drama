import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { SyntheticEvent } from 'react'
import { createBatchPromptAnalyzer } from './batchPromptAnalyzer'
import { emptyBatchAnalysis } from './batchPromptRules'
import type { BatchBoundary, BatchRuleMode } from './batchPromptRules'

export function useBatchPromptImport(scope: string, active: boolean, onEdit: () => void) {
  const [text, updateText] = useState(''), [mode, updateMode] = useState<BatchRuleMode>('manual')
  const [expression, setExpression] = useState('===任务==='), [samples, setSamples] = useState('')
  const [boundary, setBoundary] = useState<BatchBoundary>('separator'), [keepHeading, setKeepHeading] = useState(true)
  const [ignoreCase, setIgnoreCase] = useState(false), [normalizeWidth, setNormalizeWidth] = useState(false), [ignoreMarkdown, setIgnoreMarkdown] = useState(false)
  const [selectedLines, setSelectedLines] = useState(''), [expanded, setExpanded] = useState(-1)
  const request = useMemo(() => ({ text, mode, expression, samples, boundary, keepHeading, ignoreCase, normalizeWidth, ignoreMarkdown }), [text, mode, expression, samples, boundary, keepHeading, ignoreCase, normalizeWidth, ignoreMarkdown])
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
  function reset() { setText(''); setSamples(''); updateMode('manual'); setExpression('===任务==='); setBoundary('separator'); setKeepHeading(true); setIgnoreCase(false); setNormalizeWidth(false); setIgnoreMarkdown(false) }
  return {
    text, setText, mode, setMode, expression, setExpression: (value: string) => { onEdit(); setExpression(value) }, samples, setSamples: (value: string) => { onEdit(); setSamples(value) },
    boundary, setBoundary: (value: BatchBoundary) => { onEdit(); setBoundary(value) }, keepHeading, setKeepHeading: (value: boolean) => { onEdit(); setKeepHeading(value) },
    ignoreCase, setIgnoreCase: (value: boolean) => { onEdit(); setIgnoreCase(value) }, normalizeWidth, setNormalizeWidth: (value: boolean) => { onEdit(); setNormalizeWidth(value) }, ignoreMarkdown, setIgnoreMarkdown: (value: boolean) => { onEdit(); setIgnoreMarkdown(value) },
    parsed, pending, retry: () => analyzer.analyze(request), preset, editDerived, reset,
    selectedLines, rememberSelection, addSamples, expanded, toggleExpanded: (index: number) => setExpanded(previous => previous === index ? -1 : index),
  }
}
export type BatchPromptImport = ReturnType<typeof useBatchPromptImport>
