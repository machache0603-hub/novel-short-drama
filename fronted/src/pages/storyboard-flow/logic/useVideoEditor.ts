import { modelBrandIcon } from './modelBrand'
import { useCallback, useEffect, useRef } from 'react'
import type { ApiVideoModel } from '../../../api/workflow'
import type { NodeView } from './types'
import { H3_PROTOCOL, selectableVideoModels, videoModelDisplayName, videoModelSelectLabels, videoNodeOptions } from './videoModels'
import { videoGenerationState } from './nodeMedia'
import { BROWSER_VIDEO_REFERENCE_HINT, currentVideoMode, videoModes, videoModeOptions, videoParameterError } from './videoModes'
import type { FlowSelectOption } from './flowSelect'
import { modelPriceDisplay } from './modelPriceLabel'
import { isCanvasVideoModel, canvasVideoRuntimeLabel } from './videoExecutionAdapters'
import { canvasVideoReferenceHint, canvasVideoReferenceMode } from './canvasVideoReferences'

export const VIDEO_RATIOS = [
  { value: '', label: '默认' },
  { value: '16:9', label: '16:9' },
  { value: '9:16', label: '9:16' },
  { value: '1:1', label: '1:1' },
]

export function videoEditorView(node: NodeView, models: ApiVideoModel[]) {
  const selectableModels = selectableVideoModels(models)
  const model = selectableModels.find((item) => item.ref === node.modelRef)
  const options = videoNodeOptions(models, node.modelRef, node.video)
  const h3 = model?.protocol === H3_PROTOCOL
  const canvasProtocol = isCanvasVideoModel(model)
  const mode = currentVideoMode(model, node.video)
  const modes = videoModes(model).filter(item => !h3 || item.id === 'omni' || item.id === 'frames' || item.id === node.video.mode)
  const modeValue = node.video.mode || mode?.id || ''
  const parameterError = videoParameterError(model, node.video)
  const generation = videoGenerationState(node)
  const ratios = mode?.aspectRatios?.map(value => ({value,label:value})) ?? VIDEO_RATIOS
  const modelChoices = selectableModels.length
    ? [
      { value: '', label: '选择一个视频模型', disabled: true },
      ...selectableModels.map((item) => ({ value: item.ref, ...videoModelSelectLabels(item), ...modelPriceDisplay(item.price, item.requestPrice, item.priceDescription), icon: item.icon || (item.ref.startsWith('route-video:') ? '✦' : undefined), iconUrl: modelBrandIcon(`${item.protocol} ${item.model}`), disabled: item.ready === false })),
    ] satisfies FlowSelectOption[]
    : [{ value: '', label: '无可用模型', disabled: true }] satisfies FlowSelectOption[]
  return {
    ...generation,
    options,
    durationChoices: [...(h3 ? [] : [{ value: '', label: '默认' }]), ...options.durationOptions],
    resolutionChoices: [...(h3 ? [] : [{ value: '', label: '默认' }]), ...options.resolutionOptions],
    mode,
    modes,
    modeValue,
    modeChoices: videoModeOptions(modes, modeValue),
    parameterError,
    models: selectableModels.map((item) => ({ ...item, label: videoModelDisplayName(item) })),
    modelChoices,
    // A removed or stale reference must not be rendered as a model name.
    // The selector falls back to its neutral empty state until the user picks
    // one of the currently published management groups.
    modelValue: model ? node.modelRef : '',
    missingModel: !!node.modelRef && !model,
    canGenerate: !node.runDisabled && !!model && model.ready !== false && !parameterError,
    generationHint: node.runDisabled ? '工作流运行中，请等待结束' : parameterError || (!model || model.ready === false ? '请先在生成配置中选择可用模型' : canvasProtocol ? `使用${canvasVideoRuntimeLabel(model.runtime)}的个人会话，本站不收模型费；请保持客户端在线` : model.ref.startsWith('browser:pool:') ? '使用网站账号池，按本站售价预占余额，成功保存后结算；任务素材由网站账号处理' : model.protocol === 'doubao-browser' ? '使用个人账号网页额度生成，本站不扣模型费用；请保持浏览器在线' : generation.generationLabel === '重新生成' ? '在当前视频块生成，已有结果保留；可能产生模型费用' : '仅生成当前视频，可能产生模型费用'),
    referenceHint: canvasProtocol ? canvasVideoReferenceHint(model) : model?.protocol === 'doubao-browser' ? BROWSER_VIDEO_REFERENCE_HINT : model?.protocol === 'yihong-seedance' ? `参考图最多 ${mode?.imageMax ?? 0} 张（本站单张 ≤25MB）、音频 ${mode?.audioMax ?? 0} 段、视频 ${mode?.videoMax ?? 0} 段。参考素材将上传至易红。建议图片长边不超过 1280 像素、2MB；上传后的链接 72 小时有效。` : model?.protocol === 'seedance-video-tasks' ? `${mode?.id === 'frames' ? '首尾帧' : mode?.id === 'first' ? '首帧' : mode?.name ?? 'Seedance'} · 参考图最多 ${mode?.imageMax ?? 0} 张，每张 <30MB；参考视频、音频每段 2～15 秒，2.0 各类总时长 ≤15 秒。${model.referenceReady === false ? '请管理员配置素材公网地址。' : ''}` : mode?.id === 'omni' ? '1～9 张参考图 · JPG / PNG / WebP · 每张 ≤ 5MB。按图片顺序引用人物、场景或风格。' : mode?.id === 'frames' ? '选择首帧和尾帧，描述画面之间的动作与镜头变化。' : h3 ? '上传参考图后可切换全能参考或首尾帧。' : '参考图支持范围由所选模型决定。',
    uploadAccept: canvasProtocol && canvasVideoReferenceMode(model) ? '.txt,.md,.json,.csv,image/jpeg,image/png,image/webp,video/mp4' : h3 || canvasProtocol ? '.txt,.md,.json,.csv' : undefined,
    videoMediaAllowed: !canvasProtocol || !!canvasVideoReferenceMode(model),
    videoUploadAccept: canvasProtocol ? 'video/mp4' : 'video/*',
    videoAttachmentHint: canvasProtocol ? canvasVideoReferenceHint(model) : mode?.videoMax ? '上传的视频将作为全能参考素材发送给所选模型。' : '上传视频用于画布预览，不作为 H3 的参考输入；生成结果优先显示。',
    preview: node.mediaItems[0],
    previewPlaceholder: node.statusCls === 'stRunning' || node.statusCls === 'stQueued' ? '视频正在生成中' : node.statusCls === 'stFailed' ? '本次生成未完成' : '等待你的下一帧灵感',
    previewPlaceholderHint: node.statusCls === 'stRunning' || node.statusCls === 'stQueued' ? '完成后将在这里显示结果' : node.statusCls === 'stFailed' ? '请查看失败原因后重新生成' : '生成后可在这里预览视频',
    attachments: node.mediaItems.filter((item) => item.source === 'attachment'),
    extraAttachments: node.attachments.filter((item) => item.kind !== 'img' && item.kind !== 'video'),
    ratios: node.video.aspectRatio && !ratios.some((ratio) => ratio.value === node.video.aspectRatio)
      ? [...ratios, { value: node.video.aspectRatio, label: node.video.aspectRatio }] : h3 ? ratios.filter(item => item.value) : ratios,
  }
}

// 焦点保留在当前工作区，模型/资产选择等上层弹窗接管焦点时不干预。
export function useVideoEditor(node: NodeView, models: ApiVideoModel[], floating = false) {
  const dialogRef = useRef<HTMLElement | null>(null)
  const setDialogEl = useCallback((el: HTMLElement | null) => { dialogRef.current = el }, [])
  useEffect(() => {
    if (floating) return
    const previous = document.activeElement
    dialogRef.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true })
    const trapTab = (event: KeyboardEvent) => {
      const dialog = dialogRef.current
      if (event.key !== 'Tab' || !dialog?.contains(document.activeElement)) return
      const items = [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [contenteditable="true"], a[href], summary')].filter((el) => el.getClientRects().length > 0 && !el.closest('[inert]') && el.tabIndex !== -1)
      const first = items[0], last = items.at(-1)
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
    document.addEventListener('keydown', trapTab)
    return () => {
      document.removeEventListener('keydown', trapTab)
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [floating])
  return { view: videoEditorView(node, models), setDialogEl }
}
