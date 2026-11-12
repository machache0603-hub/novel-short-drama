import type { ApiVideoModel } from '../../../api/workflow'
import { H3_MODES, collectVideoReferences, currentVideoMode, videoParameterError, videoReferenceError } from './videoModes'
import type { FlowEdge, FlowNode, VideoParams } from './types'
import { executionNodeIds } from './runScope'
import { isCanvasVideoModel, canvasVideoSelectLabels, canvasVideoRuntimeLabel } from './videoExecutionAdapters'

export const MODEL_SOURCE_TEXT: Record<string, string> = { builtin: '内置', platform: '平台', user: '自定义', personal: '个人账号' }
export const SEEDANCE_PROTOCOL = 'seedance-video-tasks'
export const H3_PROTOCOL = 'autodl-minimax-h3'
export const H3_WORKFLOW = 'minimax_h3_lightx2v_no_pic'
export const H3_BASE = 'https://autodl.art'
export const REMOVED_MOCK_VIDEO_NOTICE = '内置模拟视频模型已移除，请选择真实视频模型；已有结果会保留。'

function isMockVideoModel(model: ApiVideoModel) {
  return model.ref === 'mock' || model.protocol?.trim().toLowerCase() === 'mock'
}

// 同时过滤旧后端响应，前端更新后也不再展示已移除的模拟入口。
export function selectableVideoModels(models: ApiVideoModel[]) {
  return models.filter((model) => !isMockVideoModel(model))
}

export function selectableVideoProtocols(protocols: string[]) {
  return protocols.filter((protocol) => protocol.trim().toLowerCase() !== 'mock')
}

// 展示名称与接口标识分离，不改写模型引用、工作流 ID 或用户命名。
export function videoModelDisplayName(model: ApiVideoModel) {
  if (model.protocol === 'doubao-browser' || isCanvasVideoModel(model)) return model.name
  if (model.ref?.startsWith('route-video:')) return model.name
  const seedance = model.model?.replace(/^doubao-seedance-(\d+)-(\d+)/i, 'seedance-$1.$2').match(/^(?:doubao-)?seedance-(\d+(?:\.\d+)?)(?:-(fast|mini|pro|lite))?(?:-([cz]))?(?:-\d+)?$/i)
  if (seedance) return `Seedance ${seedance[1]}${seedance[2] ? ` ${seedance[2][0].toUpperCase()}${seedance[2].slice(1).toLowerCase()}` : ''}${seedance[3] ? ` · ${seedance[3].toUpperCase()} 线` : ''}`
  if (model.ref?.startsWith('managed:')) return model.name
  const name = model.source === 'platform' && model.model ? model.model : model.name
  if (model.protocol === H3_PROTOCOL && H3_MODES.some((mode) => mode.workflow === model.model)
    && (model.source === 'platform' || name === model.model)) return 'MiniMax H3'
  return name
}

// 选择器先展示型号，账号单独放在说明中，避免 Fast 等区别被长连接名称挤掉。
export function videoModelSelectLabels(model: ApiVideoModel): { label: string; description: string; badge?: string } {
  if (isCanvasVideoModel(model)) return canvasVideoSelectLabels(model)
  if (model.protocol !== 'doubao-browser') return {
    label: videoModelDisplayName(model),
    description: model.protocol === H3_PROTOCOL ? '文生视频、多图参考与首尾帧生成' : '视频生成模型',
  }
  const variant = model.model || model.ref.split(':').at(-1)
  const label = variant === 'seedance-2.0-fast' ? 'Seedance 2.0 Fast' : variant === 'seedance-2.0' ? 'Seedance 2.0' : videoModelDisplayName(model)
  if (model.ref.startsWith('browser:pool:')) return { label, badge: '账号池', description: '网站账号池 · 按次收费' }
  const prefix = '豆包个人账号 · ', suffix = ` · ${label}`
  const account = model.name.startsWith(prefix) && model.name.endsWith(suffix)
    ? model.name.slice(prefix.length, -suffix.length).trim() : model.name
  return { label, badge: '个人', description: `个人账号 · ${account || '已连接浏览器'}` }
}

export function videoProtocolLabel(protocol: string) {
  if (isCanvasVideoModel({ protocol, ref: '' })) return '豆包画布协议'
  if (protocol === 'yihong-seedance') return '易红 API · Seedance'
  if (protocol === 'miaowu-seedance') return '喵呜 API · Seedance'
  if (protocol === H3_PROTOCOL) return 'AutoDL · MiniMax H3'
  return protocol
}

export function hasSystemVideoModel(models: ApiVideoModel[]) {
  return models.some((model) => model.source === 'platform' && !isMockVideoModel(model) && model.ready === true)
}

// 选择平台引用即可使用服务端密钥，选择器和自定义表单都不接触系统凭证。
export function videoModelDialogOptions(models: ApiVideoModel[], nodes: FlowNode[], nodeId: string) {
  const targets = nodes.filter((node) => node.role === 'video').map((node) => ({ id: node.id, title: node.title }))
  const target = nodes.find((node) => node.id === nodeId && node.role === 'video')
  return {
    targets,
    targetId: target?.id ?? '',
    hasSystemModel: hasSystemVideoModel(models),
    models: selectableVideoModels(models).sort((a, b) => Number(b.source === 'platform' && b.ready === true) - Number(a.source === 'platform' && a.ready === true)).map((model) => ({
      ...model,
      name: videoModelDisplayName(model),
      selected: !!target && target.model === model.ref,
      canUse: !!target && model.ready !== false,
      useLabel: model.source === 'platform' ? '使用系统模型' : '使用此模型',
      credentialNotice: isCanvasVideoModel(model) ? `${canvasVideoRuntimeLabel(model.runtime)} · 使用本地个人会话 · 本站不收模型费` : model.ref.startsWith('browser:pool:') ? '网站自动分配账号 · 按次收费 · 无需连接个人浏览器' : model.source === 'platform' && model.protocol !== 'mock' && model.ready === true ? '系统密钥已配置 · 无需填写 Token' : '',
    })),
  }
}

interface VideoModelForm {
  id: string; name: string; protocol: string; base: string; model: string; key: string
}

export function patchVideoModelForm(form: VideoModelForm, field: Exclude<keyof VideoModelForm, 'id'>, value: string): VideoModelForm {
  const next = { ...form, [field]: value }
  // 只补新表单的空字段，编辑已有配置时不擅自覆盖用户地址、模型或密钥。
  if (field === 'protocol' && value === H3_PROTOCOL && !form.id) {
    next.name ||= 'MiniMax H3 文生视频'
    next.base ||= H3_BASE
    next.model ||= H3_WORKFLOW
  }
  return next
}

export function videoModelFormError(form: VideoModelForm) {
  if (form.protocol.trim().toLowerCase() === 'mock') return REMOVED_MOCK_VIDEO_NOTICE
  if (!form.name.trim() || !form.protocol.trim() || !form.model.trim()) return '名称、厂商协议与模型 ID 都要填写'
  try {
    const url = new URL(form.base.trim())
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return '接口地址需为无凭证、无查询参数的 HTTPS 地址'
    if (form.protocol === H3_PROTOCOL && !['', '/', '/api/v1', '/api/v1/'].includes(url.pathname)) return 'H3 基础地址填写 https://autodl.art，不要粘贴完整的提交任务路径'
  } catch { return '请填写有效的 HTTPS 接口地址' }
  if (form.protocol === H3_PROTOCOL) {
    if (!H3_MODES.some((mode) => mode.workflow === form.model.trim())) return '请选择已支持的 H3 文生视频、多图参考或首尾帧工作流 ID'
    if (!form.id && !form.key.trim()) return '请填写 AutoDL ComfyUI 分组的 Token'
  }
  return ''
}

export function videoDurationOptions(current: number, maximum?: number) {
  // 未声明上限的协议提供常用 1～30 秒；已有合法值仍保留，不截断历史参数。
  const values = Array.from({ length: Math.min(maximum ?? 30, 120) }, (_, index) => index + 1)
  const options = values.map((value) => ({ value: String(value), label: `${value} 秒`, disabled: false }))
  if (current && !values.includes(current)) options.push({ value: String(current), label: `${current} 秒`, disabled: !Number.isInteger(current) || current < 1 || (maximum != null && current > maximum) })
  return options
}

export function videoNodeOptions(models: ApiVideoModel[], ref: string, params: VideoParams) {
  const model = models.find((model) => model.ref === ref)
  const removed = ref === 'mock' || !!model && isMockVideoModel(model)
  const h3 = model?.protocol === H3_PROTOCOL
  const mode = currentVideoMode(model, params)
  const resolutions = mode?.resolutions ?? (h3 ? ['480p', '768p'] : ['480p', '720p', '1080p'])
  const resolutionOptions = resolutions.map((value) => ({ value, label: value, disabled: false }))
  if (params.resolution && !resolutions.includes(params.resolution)) {
    resolutionOptions.push({ value: params.resolution, label: `${params.resolution}（此模型不支持，请重选）`, disabled: true })
  }
  return {
    configurationNotice: removed ? REMOVED_MOCK_VIDEO_NOTICE : !ref ? hasSystemVideoModel(models)
      ? '系统视频模型已配置。在视频编辑器的生成配置中选择平台模型即可使用，无需填写 Token。'
      : '尚未选择视频模型，不会发起真实生成。请在视频编辑器的生成配置中选择已有模型；系统模型由管理员在管理后台配置，也可添加自己的模型。'
      : !model ? '原视频模型已失效，请重新配置或选择。'
      : model.ready === false ? '当前模型暂不可用，请重新选择模型或联系本站客服。'
      : isCanvasVideoModel(model) ? `通过${canvasVideoRuntimeLabel(model.runtime)}执行，请保持客户端在线。支持单项和批量队列任务，本站不收模型费。`
      : model.ref.startsWith('browser:pool:') ? '使用网站账号池，按显示价格收取本站费用；提示词与参考素材将发送到网站维护的账号。'
      : model.source === 'platform' && model.ready === true ? '当前使用系统模型，后端自动使用管理员配置的密钥，无需在页面填写 Token。' : '',
    resolutionOptions,
    durationMin: mode?.durationMin ?? (h3 ? 1 : 0),
    durationMax: mode?.durationMax,
    durationOptions: videoDurationOptions(params.durationSec ?? 0, mode?.durationMax).map(option => ({...option, disabled: option.disabled || Number(option.value) < (mode?.durationMin ?? 1) || !!mode?.durationOptions?.length && !mode.durationOptions.includes(Number(option.value))})),
    durationPlaceholder: mode?.durationDefault ? `默认 ${mode.durationDefault} 秒` : h3 ? '默认 5 秒' : '厂商默认',
    defaultLabel: h3 ? '默认 768p' : '厂商默认',
    ratioDefaultLabel: h3 ? '默认竖屏' : '厂商默认',
    hint: isCanvasVideoModel(model)
      ? 'Seedance 2.0 Fast · 1～15 秒，默认 5 秒、16:9，提示词最多 4000 字符。支持单项与批量队列任务，批量按可用会话执行，画质由上游决定。提交待核对或下载失败时继续原任务，不重新生成。'
      : model?.protocol === 'miaowu-seedance'
      ? `${model.model}：${mode?.durationOptions?.join(' / ') || `${mode?.durationMin}～${mode?.durationMax}`} 秒，${resolutions.join('/')}。参考图最多 ${mode?.imageMax ?? 0} 张、音频 ${mode?.audioMax ?? 0} 段、视频 ${mode?.videoMax ?? 0} 段；参考视频总时长不能超过输出时长。最多等待 90 分钟，停止本地等待不代表上游取消，请勿重复提交。`
      : model?.protocol === 'yihong-seedance'
      ? `${model.model}：${mode?.durationOptions?.join(' / ') || (mode?.durationMin === mode?.durationMax ? mode?.durationMax : `${mode?.durationMin}～${mode?.durationMax}`)} 秒，${resolutions.join('/')}。参考图最多 ${mode?.imageMax ?? 0} 张、音频 ${mode?.audioMax ?? 0} 段、视频 ${mode?.videoMax ?? 0} 段。每 15 秒查询，最多等待 45 分钟；停止本地等待不代表上游已取消，请勿重复提交。`
      : h3
      ? `${mode?.name ?? 'H3'}：1～${mode?.durationMax ?? 15} 秒，${resolutions.join('/')}，支持横屏、竖屏或方形。${mode?.id === 'omni' ? '全模态当前接入多图参考（1～9 张），不支持音频或视频参考。' : mode?.id === 'frames' ? '需指定首帧和尾帧，不支持音频参考；此工作流未开放种子参数。' : '文生视频不接收参考图片或音频。'}停止运行仅停止本地等待，远端任务仍可能计费。`
      : '在输入里使用 @ 可引用上游图片作参考；参考图片和音频的支持范围由厂商决定。视频模型需配置有效密钥。',
  }
}

// 与后端实际重跑范围一致：只检查本次执行的节点，不擅自把单节点运行改成付费下游重跑。
export function videoRunIssue(nodes: FlowNode[], edges: FlowEdge[], models: ApiVideoModel[], from: string, mode: 'single' | 'downstream') {
  const execute = executionNodeIds(nodes, edges, from, mode)
  for (const node of nodes) {
    if (node.role !== 'video' || !execute.has(node.id)) continue
    const model = models.find((item) => item.ref === node.model)
    const message = node.model === 'mock' || !!model && isMockVideoModel(model) ? REMOVED_MOCK_VIDEO_NOTICE
      : !node.model ? '请先为视频块选择系统视频模型或自定义视频模型'
      : !model ? '视频模型不存在，请重新选择'
      : model.ready === false ? '当前模型暂不可用，请重新选择模型或联系本站客服。'
      : videoParameterError(model, node.video ?? {}) || videoReferenceError(currentVideoMode(model, node.video ?? {}), node.video ?? {}, collectVideoReferences(node.id, nodes, edges))
    if (message) return { nodeId: node.id, message }
  }
  return null
}
