import { useCallback, useEffect, useRef, useState } from 'react'
import { getTaskDefaults, saveTaskDefaults, type ImageTaskPreset, type TaskDefault, type TaskDefaults } from '../../../api/taskDefaults'
import { useStableEvent } from './useStableEvent'
import type { ApiImageQuality } from '../../../api/workflow'
import type { NodeRole, VideoParams } from './types'
import { imagePresetAsDefault, imageTaskPresets, MAX_IMAGE_PRESETS, nextImagePresetName, taskDefaultsContentError, TASK_DEFAULT_KINDS } from './taskDefaults'
import { useFlowDialog } from './useFlowDialog'
import { imageParameterView } from './imageParameters'
import { imageModelOptions } from './imageModelOptions'
import { taskModelSelectOptions, type FlowSelectOption } from './flowSelect'
import { changeVideoMode, currentVideoMode, videoModeOptions, videoModes, videoParameterError } from './videoModes'
import { fillVideoDefaults } from './videoDefaults'
import { videoModelSelectLabels } from './videoModels'
import { modelPriceDisplay } from './modelPriceLabel'
import { useTaskDefaultCatalog } from './useTaskDefaultCatalog'
import { catalogKind, changedTaskModel, TASK_DEFAULT_LOAD_TIMEOUT, type TaskDefaultCatalog, type TaskDefaultCatalogCache } from './taskDefaultLoading'

const EMPTY: TaskDefault = { enabled: false, prompt: '', model: '' }
const SELECT_MODEL = [{ value: '', label: '选择模型后设置' }]
const MODEL_QUALITY = [{ value: '', label: '由模型决定' }]
const INHERIT: FlowSelectOption = { value: '', label: '沿用最近模型与参数' }
function message(error: unknown) { return error instanceof Error ? error.message : '请求失败，请重试' }
function parametersError(kind: NodeRole, item: TaskDefault, catalog: TaskDefaultCatalog) {
  if (!item.enabled) return ''
  if ([...item.prompt].length > 50000) return '初始提示词最多 50,000 字。'
  if (!item.model) return ''
  if (kind === 'image') {
    const model = catalog.image.find(m => m.ref === item.model)
    if (!model?.ready) return '图片模型不可用，请重新选择或停用此类模板。'
    return imageParameterView(model, item.image, 0, false).parameterError
  }
  if (kind === 'video') {
    const model = catalog.video.find(m => m.ref === item.model)
    if (!model || model.ready === false) return '视频模型不可用，请重新选择或停用此类模板。'
    return videoParameterError(model, item.video ?? {})
  }
  return catalog.text.some(m => m.ref === item.model) ? '' : '文字模型不可用，请重新选择或沿用最近模型。'
}
function options(values: string[], current: string, suffix = ''): FlowSelectOption[] {
 const result: FlowSelectOption[] = [{ value: '', label: '使用模型默认' }, ...values.map(value => ({ value, label: value + suffix }))]
 if (current && !values.includes(current)) result.push({ value: current, label: current + '（不支持，请重选）', disabled: true })
 return result
}
export function useTaskDefaultsDialog(onSaved: (value: TaskDefaults) => void, onClose: () => void, onLoaded: (value: TaskDefaults) => void,
  initialValue: TaskDefaults | undefined, initialCatalog: TaskDefaultCatalogCache, onCatalogLoaded: (cache: TaskDefaultCatalogCache) => void) {
 const loaded = useStableEvent(onLoaded)
  const [initial] = useState(initialValue)
  const [kind, setKind] = useState<NodeRole>('image')
  const [draft, setDraft] = useState<TaskDefaults>(() => initialValue ?? { revision: 0, items: {} })
  const [baseline, setBaseline] = useState(initialValue)
  const [presetId, setPresetId] = useState('')
  const modelCatalog = useTaskDefaultCatalog(initialCatalog, onCatalogLoaded)
  const catalog = modelCatalog.catalog
  const [loading, setLoading] = useState(!initialValue)
  const [ready, setReady] = useState(!!initialValue)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const alive = useRef(true)
  const saving = useRef(false)
  const sequence = useRef(0)
  const request = useRef<AbortController | null>(null)
  const load = useCallback(async () => {
    const id = ++sequence.current
    request.current?.abort()
    const controller = new AbortController(); request.current = controller
    const timer = window.setTimeout(() => controller.abort(), TASK_DEFAULT_LOAD_TIMEOUT)
    setLoading(true); setError(''); setSaved(false)
    try {
      const value = await getTaskDefaults(controller.signal)
      if (!alive.current || id !== sequence.current) return
      loaded(value); setDraft(value); setBaseline(value); setPresetId(''); setReady(true)
    } catch (e) { if (alive.current && id === sequence.current) setError(controller.signal.aborted ? '模板读取超时，请重新加载。' : message(e)) }
    finally { window.clearTimeout(timer); if (alive.current && id === sequence.current) setLoading(false) }
  }, [loaded])
  useEffect(() => {
    alive.current = true
    let active = true
    // 画布已有账号模板时直接展示；冷启动只等待模板，不等待模型目录。
    if (!initial) void Promise.resolve().then(() => { if (active) return load() })
    const invalidate = () => { active = false; alive.current = false; sequence.current++; request.current?.abort() }
    return invalidate
  }, [load, initial])
  function close() { if (!saving.current) onClose() }
  const dialog = useFlowDialog(close)
  const presets = imageTaskPresets(draft)
  const preset = kind === 'image' ? presets.find(entry => entry.id === presetId) : undefined
  const item = preset ? imagePresetAsDefault(preset) : draft.items[kind] ?? EMPTY
  const currentCatalogKind = catalogKind(kind)
  const catalogReady = modelCatalog.ready[currentCatalogKind]
  const imageModel = catalog.image.find(m => m.ref === item.model)
  const videoModel = catalog.video.find(m => m.ref === item.model)
  const image = imageParameterView(imageModel, item.image, 0, false)
  const video = item.video ?? {}
  const mode = currentVideoMode(videoModel, video)
  const modes = videoModes(videoModel)
  const ownModelOptions: FlowSelectOption[] = kind === 'image'
    ? imageModelOptions(catalog.image, item.model ?? '', 'ready', '', false)
    : kind === 'video'
      ? catalog.video.map(m => ({ value: m.ref, ...videoModelSelectLabels(m), disabled: m.ready === false, ...modelPriceDisplay(m.price, m.requestPrice, m.priceDescription) }))
      : taskModelSelectOptions(catalog.text, item.model ?? '')
  const modelOptions = [preset ? { value: '', label: '沿用通用默认 / 最近配置' } : INHERIT, ...ownModelOptions.filter(option => option.value)]
  if (item.model && !modelOptions.some(m => m.value === item.model)) modelOptions.push({ value: item.model, label: catalogReady ? '已保存模型（不可用，请重选）' : '已保存模型（等待目录加载）', disabled: true })
  function changePresets(update: (entries: ImageTaskPreset[]) => ImageTaskPreset[]) {
    if (busy || loading) return
    setDraft(prev => ({ ...prev, items: { ...prev.items, image: { ...(prev.items.image ?? EMPTY), imagePresets: update(imageTaskPresets(prev)) } } }))
    setError(''); setSaved(false)
  }
  function patch(value: Partial<TaskDefault>) {
    if (busy || loading) return
    if (preset) {
      const { title, prompt, model, image } = { ...item, ...value }
      changePresets(entries => entries.map(entry => entry.id === preset.id ? { ...entry, title, prompt, model, image } : entry))
    } else {
      setDraft(prev => ({ ...prev, items: { ...prev.items, [kind]: { ...(prev.items[kind] ?? EMPTY), ...value } } }))
      setError(''); setSaved(false)
    }
  }
  function addPreset(copy = false) {
    if (busy || loading || !ready || presets.length >= MAX_IMAGE_PRESETS) return
    const id = crypto.randomUUID()
    const next: ImageTaskPreset = copy && preset
      ? { ...preset, id, name: nextImagePresetName(presets, `${preset.name.trim().slice(0, 40)} 副本`) }
      : { id, name: nextImagePresetName(presets), prompt: '' }
    changePresets(entries => [...entries, next]); setPresetId(id)
  }
  function deletePreset() {
    if (!preset || busy || loading) return
    changePresets(entries => entries.filter(entry => entry.id !== preset.id)); setPresetId('')
  }
  function renamePreset(name: string) {
    if (preset) changePresets(entries => entries.map(entry => entry.id === preset.id ? { ...entry, name } : entry))
  }
  function changeModel(model: string) {
    if (kind === 'image') {
      const caps = catalog.image.find(m => m.ref === model)?.capabilities
      patch({ model, image: model ? { aspectRatio: caps?.aspectRatios.includes('1:1') ? '1:1' : caps?.aspectRatios[0], resolution: caps?.defaultResolution ?? caps?.resolutions[0], quality: (caps?.defaultQuality ?? caps?.qualities[0]) as ApiImageQuality | undefined } : undefined })
    } else if (kind === 'video') patch({ model, video: model ? fillVideoDefaults({}, catalog.video.find(m => m.ref === model)) : undefined })
    else patch({ model })
  }
  function patchVideo(value: Partial<VideoParams>) { patch({ video: { ...video, ...value } }) }
  function changeMode(value: string) { const next = modes.find(m => m.id === value); if (next) patchVideo(fillVideoDefaults(changeVideoMode(video, next), videoModel)) }
  function validationError(role: NodeRole, entry: TaskDefault, before?: TaskDefault) {
    if (entry.enabled && [...entry.prompt].length > 50000) return '初始提示词最多 50,000 字。'
    if (!modelCatalog.ready[catalogKind(role)]) return changedTaskModel(entry, before) ? '模型目录尚未加载完成，请重试模型列表后保存参数。' : ''
    return parametersError(role, entry, catalog)
  }
  const issues = [
    ...TASK_DEFAULT_KINDS.flatMap(tab => { const entry = draft.items[tab.kind]; const issue = entry && validationError(tab.kind, entry, baseline?.items[tab.kind]); return issue ? [{ kind: tab.kind, presetId: '', message: `${tab.name}：${issue}` }] : [] }),
    ...presets.flatMap(entry => { const before = baseline?.items.image?.imagePresets?.find(saved => saved.id === entry.id); const issue = validationError('image', imagePresetAsDefault(entry), before ? imagePresetAsDefault(before) : undefined); return issue ? [{ kind: 'image' as const, presetId: entry.id, message: `${entry.name}：${issue}` }] : [] }),
  ]
  async function save() {
    if (saving.current || !ready || loading) return
    const contentError = taskDefaultsContentError(draft)
    if (contentError) { setKind('image'); setError(contentError); return }
    if (issues.length) { setKind(issues[0].kind); setPresetId(issues[0].presetId); setError(issues[0].message); return }
    saving.current = true; setBusy(true); setError(''); setSaved(false)
    try {
      const value = await saveTaskDefaults(draft)
      if (alive.current) {
        // Continue editing against the returned revision without remounting the
        // dialog or changing the selected type/category and scroll position.
        setDraft(value); setBaseline(value); setSaved(true); onSaved(value)
      }
    }
    catch (e) { if (alive.current) setError(message(e)) }
    finally { saving.current = false; if (alive.current) setBusy(false) }
  }
  return { ...dialog, close, kind, setKind, item, tabs: TASK_DEFAULT_KINDS.map(tab => ({ ...tab, enabled: !!draft.items[tab.kind]?.enabled, description: tab.kind === 'image' && presets.length ? `${presets.length} 个分类预设` : draft.items[tab.kind]?.enabled ? '已启用模板' : '使用默认设置' })),
    presets, preset, presetId, selectPreset: setPresetId, addPreset: () => addPreset(), copyPreset: () => addPreset(true), deletePreset, renamePreset,
    canAddPreset: presets.length < MAX_IMAGE_PRESETS, contentError: taskDefaultsContentError(draft),
    resetLabel: preset ? '重置当前预设' : kind === 'image' ? '重置通用默认' : '重置此类任务',
    loading, busy, saved, error, ready, reload: () => { void load(); modelCatalog.reload() }, save: () => void save(), reset: () => patch({ ...EMPTY, title: '', image: undefined, video: undefined }),
    catalogReady, catalogPending: !!modelCatalog.pending[currentCatalogKind], catalogError: modelCatalog.errors[currentCatalogKind], retryCatalog: () => modelCatalog.retry(currentCatalogKind),
    title: TASK_DEFAULT_KINDS.find(tab => tab.kind === kind)!.name, patch, changeModel, modelOptions, image, patchImage: (value: Partial<TaskDefault['image']>) => patch({ image: { ...item.image, ...value } }),
    video, mode, videoModel, patchVideo, changeMode, modeOptions: videoModeOptions(modes, video.mode || mode?.id || ''),
    durationOptions: options((mode?.durationOptions ?? (mode ? Array.from({ length: Math.min(120, mode.durationMax - (mode.durationMin ?? 1) + 1) }, (_, i) => i + (mode.durationMin ?? 1)) : [])).map(String), video.durationSec ? String(video.durationSec) : '', ' 秒'),
    ratioOptions: options(mode?.aspectRatios ?? ['16:9', '9:16', '1:1'], video.aspectRatio || ''), resolutionOptions: options(mode?.resolutions ?? [], video.resolution || ''),
    cameraOptions: [{ value: '', label: mode?.cameraMovements?.length ? '使用模型默认' : item.model ? '该模型不支持运镜设置' : '选择模型后设置' }, ...(mode?.cameraMovements ?? []).map(value => ({ value, label: value === 'auto' ? '自动运镜' : '固定镜头' }))],
    audioValue: video.generateAudio == null ? '' : String(video.generateAudio), changeAudio: (value: string) => patchVideo({ generateAudio: value === '' ? null : value === 'true' }),
    changeDuration: (value: string) => patchVideo({ durationSec: value === '' ? 0 : Number(value) }), changeSeed: (value: string) => patchVideo({ seed: value === '' ? null : Number(value) }),
    changeQuality: (value: string) => patch({ image: { ...item.image, quality: value as ApiImageQuality } }),
    parameterDisabled: busy || !item.enabled || !item.model || !catalogReady,
    imageRatioOptions: item.model ? image.ratios : SELECT_MODEL, imageResolutionOptions: item.model ? image.resolutions : SELECT_MODEL,
    imageQualityOptions: !item.model ? SELECT_MODEL : image.qualities.length ? image.qualities : MODEL_QUALITY,
    audioOptions: [{ value: '', label: mode?.generateAudio ? '使用模型默认' : item.model ? '该模型不支持声音设置' : '选择模型后设置' }, { value: 'true', label: '带声音' }, { value: 'false', label: '无声' }],
    parameterHint: item.model && !catalogReady ? '模型列表加载后可设置参数，已有配置会保留。' : !item.model ? preset ? '未指定模型时，沿用已启用的图片通用默认模型与参数，否则沿用最近配置。' : '先选择默认模型，即可设置下方参数；沿用最近模型时，参数也沿用最近设置。' : '新建任务自动使用以下参数；可选范围随模型变化。',
    parameterError: catalogReady ? parametersError(kind, item, catalog) : '', chars: [...item.prompt].length, isMedia: kind === 'image' || kind === 'video', hasModel: kind !== 'input' && kind !== 'output',
  }
}
