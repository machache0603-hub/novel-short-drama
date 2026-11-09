import type { FlowGroup, FlowNode, NodeRole, NodeView } from './types'
import { videoPauseReason } from './videoGenerationProgress'
import { siteErrors, walletError } from '../../../utils/siteErrors'
import { imageErrorCodes, imageErrorNotice } from '../../../utils/imageErrors'

// Presentation fixtures only. Never put these states in workflow runs, image
// generations, usage records or browser queues.
export const TASK_STATE_PREVIEW = 'task-states-v1'
export const TASK_STATE_PREVIEW_NAME = '任务块样式测试 · 全状态'
interface PreviewCase { key: string; title: string; role: NodeRole; view: Partial<NodeView>; media?: 'image' | 'video' }
interface PreviewSection { key: string; name: string; cases: PreviewCase[] }
const roles: [NodeRole, string][] = [['input', '输入'], ['work', '文字'], ['universal', '万能'], ['output', '输出'], ['image', '图片'], ['video', '视频']]
const sample = '【测试正文】\n清晨，柔和的阳光落在营地。人物走过石台，镜头缓缓前移。\n此内容只用于检查任务块显示。'
const item = (key: string, title: string, role: NodeRole, view: Partial<NodeView> = {}, media?: PreviewCase['media']): PreviewCase => ({ key, title, role, view, media })
const failed = (message: string): Partial<NodeView> => ({ statusCls: 'stFailed', statusText: '失败', error: message })
const message = (label: string, text: string, tone: 'status' | 'error' = 'error'): Partial<NodeView> => ({ submissionFeedback: { label, message: text, tone, full: true } })
const progress = (value: number, label: string, kind?: 'browser' | 'indeterminate'): Partial<NodeView> => ({ statusCls: 'stRunning', statusText: '运行中', videoProgress: value, videoProgressLabel: label, videoProgressKind: kind })
const queue: Partial<NodeView> = { statusCls: 'stQueued', statusText: '排队中', queuePosition: 3, queueTotal: 12 }
const done: Partial<NodeView> = { statusCls: 'stDone', statusText: '完成' }
const paused = (phase: string): Partial<NodeView> => ({ statusCls: 'stIdle', statusText: '已暂停', videoPaused: true, error: videoPauseReason(phase) })

const errors: [string, string, string][] = [
  ['model', '模型不可用', siteErrors.model],
  ['balance', '本站余额不足', walletError],
  ['quota', '服务额度不足', siteErrors.unavailable],
  ['permission', '服务鉴权异常', siteErrors.unavailable],
  ['reference', '参考图缺失', '第 2 张参考图已不可用，请重新选择素材后发送。'],
  ['size', '参考图超限', '第 1 张参考图超过当前模型的单张大小限制，请更换或压缩图片。'],
  ['format', '素材格式错误', '参考素材格式不受支持，请使用当前模型支持的格式。'],
  ['parameters', '参数不匹配', siteErrors.parameters],
  ['network', '网络连接失败', siteErrors.failed],
  ['timeout', '请求超时', siteErrors.timeout],
  ['review', '内容审核未通过', siteErrors.content],
  ['save', '结果保存待核对', siteErrors.uncertain],
]

// Titles describe synthetic test scenarios; card bodies reuse the production
// public messages. Raw provider diagnostics must never be bundled or displayed.
const serviceErrors: [string, string, string][] = [
  ['quota', '服务额度不足', siteErrors.unavailable],
  ['auth', '服务鉴权异常', siteErrors.unavailable],
  ['busy', '请求限流或服务繁忙', siteErrors.busy],
  ['timeout', '生成服务响应超时', siteErrors.timeout],
  ['content', '内容检查未通过', siteErrors.content],
  ['parameters', '参数或参考素材被拒绝', siteErrors.parameters],
  ['model', '模型不可用', siteErrors.model],
  ['uncertain', '提交或查询结果待确认', siteErrors.uncertain],
  ['download', '成片下载结果待确认', siteErrors.uncertain],
  ['save', '成片保存结果待确认', siteErrors.uncertain],
  ['gateway', '生成服务内部错误', siteErrors.failed],
  ['unknown', '未识别的服务错误', siteErrors.failed],
]
const serviceRoles: [NodeRole, string][] = [['image', '图片'], ['video', '视频'], ['work', '文字']]

export const taskStateSections: PreviewSection[] = [
  { key: 'image-notices', name: `图片错误与官方文档 · ${imageErrorCodes.length} 种情况`, cases: imageErrorCodes.map(code => {
    const notice = imageErrorNotice(code, 'route-image:gpt-image-2')
    return item(`image-notice-${code}`, `图片 · ${notice.label}`, 'image', { imageFeedback: notice, statusCls: notice.tone === 'error' ? 'stFailed' : 'stIdle' })
  }) },
  { key: 'empty', name: '01 · 六类任务空态', cases: roles.map(([role, name]) => item(`${role}-empty`, `${name} · 正常空任务`, role)) },
  ...roles.filter(([role]) => !['image', 'video'].includes(role)).map(([role, name], index) => ({
    key: role, name: `${String(index + 2).padStart(2, '0')} · ${name}任务`, cases: [
      item(`${role}-ready`, `${name} · 已填写正文`, role, { inputPreview: sample }),
      item(`${role}-queue`, `${name} · 队列 3/12`, role, queue),
      item(`${role}-running`, `${name} · 处理中`, role, { statusCls: 'stRunning', statusText: '运行中' }),
      item(`${role}-done`, `${name} · 已完成`, role, { ...done, inputPreview: '已完成的示例文本。\n段落、标点与换行均保留。', output: sample }),
      item(`${role}-error`, `${name} · 执行失败`, role, failed(role === 'input' ? '输入文件读取失败，请检查文件是否仍然可用。' : role === 'output' ? '输出保存失败，请稍后重试。' : '任务执行失败，请检查模型配置后重试。')),
      item(`${role}-stopped`, `${name} · 已停止`, role, { statusText: '已停止等待' }),
    ],
  })),
  { key: 'image-progress', name: '06 · 图片进度与暂停', cases: [
    item('image-queue', '图片 · 队列 3/12', 'image', queue),
    ...[0, 10, 30, 80, 90, 95, 99].map(value => item(`image-progress-${value}`, `图片 · 阶段进度 ${value}%`, 'image', { statusCls: 'stRunning', imageProgress: value })),
    item('image-paused', '图片 · 已暂停', 'image', { imagePaused: true, statusText: '已暂停' }),
    item('image-stopped', '图片 · 已停止等待', 'image', { statusText: '已停止等待' }),
    item('image-submitting', '图片 · 保存并提交', 'image', message('正在提交', '正在保存并提交图片任务，请稍候。', 'status')),
    item('image-missing', '图片 · 任务不存在', 'image', message('请检查图片任务', '任务节点不存在')),
  ] },
  { key: 'video-progress', name: '07 · 视频各处理阶段', cases: [
    item('video-queue', '视频 · 队列 3/12', 'video', queue),
    ...[[5, '正在处理请求'], [10, '准备参考素材'], [15, '正在提交请求'], [20, '排队中'], [35, '生成中'], [80, '正在下载成片'], [90, '正在保存视频']].map(([value, label], index) => item(`video-stage-${index}`, `视频 · ${label}`, 'video', progress(Number(value), String(label)))),
    item('video-reference-upload', '视频 · 素材上传序号', 'video', progress(10, '第 1/7 张参考图 · 正在上传')),
    item('video-submitting', '视频 · 保存并提交', 'video', message('正在提交', '正在保存并提交视频任务，请稍候。', 'status')),
    item('video-stopped', '视频 · 已停止等待', 'video', { statusText: '已停止等待', mediaNotice: '已停止本地等待' }),
    item('video-frames', '视频 · 首尾帧缺失', 'video', message('请检查视频参数', '请指定首帧和尾帧参考图。')),
  ] },
  { key: 'browser-progress', name: '08 · 个人账号进度同步', cases: [
    item('browser-review-retry', '个人账号 · 审核不通过可重试', 'video', { ...failed('审核不通过'), videoReviewRejected: true, videoRetryRunId: 'preview-review' }),
    ...[0, 37.5, 99, 100].map(value => item(`browser-progress-${value}`, `个人账号 · 网页进度 ${value}%`, 'video', progress(value, value === 100 ? '等待成片就绪' : '生成中', 'browser'))),
    item('browser-indeterminate', '个人账号 · 未提供百分比', 'video', { ...progress(0, '生成中', 'indeterminate'), videoProgress: undefined }),
    item('browser-return', '个人账号 · 保存成片', 'video', progress(90, '正在保存视频')),
  ] },
  { key: 'browser-paused', name: '09 · 个人账号暂停原因', cases: [
    ['login', '需要登录'], ['verification', '需要验证'], ['parameters', '模型或参数不可用'], ['page_changed', '控件未就绪'], ['uncertain', '提交结果待确认'], ['download', '成片回传待重试'], ['disconnected', '连接中断'], ['generation', '任务需要检查'], ['canvas_adapter', '旧版连接未接通'],
  ].map(([phase, name]) => item(`browser-${phase}`, `个人账号 · ${name}`, 'video', paused(`browser_${phase}`))) },
  { key: 'image-errors', name: '10 · 图片错误与校验', cases: errors.map(([key, title, text]) => item(`image-error-${key}`, `图片 · ${title}`, 'image', failed(text))) },
  { key: 'video-errors', name: '11 · 视频错误与校验', cases: errors.map(([key, title, text]) => item(`video-error-${key}`, `视频 · ${title}`, 'video', failed(text))) },
  { key: 'edge-cases', name: '12 · 提交及长文案边界', cases: [
    item('error-long', '视频 · 多行长错误', 'video', failed('任务暂时无法完成。\n第 1/7 张参考图：素材上传未完成，请保留当前任务并检查连接。\n提交结果尚未确认，请先检查原任务状态，避免重复生成。\n恢复后继续原任务；如需修改参数，请结束本次等待后重试。\n这段较长的示例用于检查滚动条、文字换行和卡片边界。')),
    item('paused-long', '视频 · 多行长暂停', 'video', { ...paused('browser_page_changed'), error: '第 1/7 张参考图 · 申请上传授权：暂时无法接入本次素材，请保留原页面后继续检查。\n网络恢复后只核对原素材，不重复生成。\n较长内容应可滚动，底部操作仍然可见。' }),
    item('error-submit', '视频 · 提交失败', 'video', message('提交失败', '启动运行失败：生成参数或参考素材不符合当前模型要求，请检查后重试。')),
    item('error-busy', '文字 · 重复提交', 'work', message('提交失败', '当前任务已在运行，请等待完成后重试。')),
    item('error-download', '视频 · 下载失败', 'video', message('保存失败', '文件读取失败，请稍后重试下载。')),
    item('error-count', '视频 · 参考图数量超限', 'video', message('请检查参考素材', '当前模型最多支持 9 张参考图，请移除多余素材。')),
  ] },
  { key: 'saved-media', name: '13 · 已有结果与再次生成', cases: [
    item('image-done', '图片 · 已完成', 'image', done, 'image'),
    item('video-done', '视频 · 已完成', 'video', { ...done, videoProgress: 100 }, 'video'),
    item('image-regenerate', '图片 · 保留旧图生成中', 'image', { statusCls: 'stRunning', imageProgress: 30, imageProgressCompact: true }, 'image'),
    item('video-regenerate', '视频 · 保留旧视频生成中', 'video', progress(35, '生成中'), 'video'),
    item('image-failed-history', '图片 · 失败后保留旧图', 'image', failed('本次生成失败，已有图片仍可使用。'), 'image'),
    item('video-failed-history', '视频 · 失败后保留旧视频', 'video', failed('本次生成失败，已有视频仍可使用。'), 'video'),
    item('video-paused-history', '视频 · 暂停并保留旧结果', 'video', paused('browser_disconnected'), 'video'),
    item('image-reference', '图片 · 仅参考素材', 'image', { imageDisplayOnly: true }, 'image'),
    item('video-reference', '视频 · 仅参考素材', 'video', { mediaDisplayOnly: true }, 'video'),
  ] },
  ...serviceRoles.map(([role, name], index) => ({
    key: `${role}-service-errors`, name: `${index + 14} · ${name}生成服务错误`,
    cases: serviceErrors.map(([key, title, text]) => item(`${role}-service-${key}`, `${name} · ${title}`, role, failed(text))),
  })),
]

const idFor = (key: string) => `preview_${key}`
const casesById = new Map(taskStateSections.flatMap(section => section.cases.map(value => [idFor(value.key), value] as const)))
export function taskStatePreviewDefinition() {
  const nodes: FlowNode[] = []
  const groups: FlowGroup[] = []
  taskStateSections.forEach((section, sectionIndex) => {
    groups.push({ id: `preview_group_${section.key}`, name: section.name, nodeIds: section.cases.map(value => idFor(value.key)), collapsed: false })
    section.cases.forEach((value, index) => nodes.push({
      id: idFor(value.key), title: value.title, role: value.role, icon: value.role === 'work' || value.role === 'universal' ? 'custom' : value.role === 'video' ? 'shot' : value.role,
      io: value.role === 'input' || value.role === 'output' || value.role === 'image', x: sectionIndex * 1040 + index % 3 * 300, y: Math.floor(index / 3) * 215,
      model: '', instructions: '', instr: '', input: '', reads: [], writes: [],
    }))
  })
  return { name: TASK_STATE_PREVIEW_NAME, previewKind: TASK_STATE_PREVIEW, nodes, edges: [], groups }
}

export function taskStatePreviewViews(views: NodeView[]): NodeView[] {
  return views.map(node => {
    const example = casesById.get(node.id)
    if (!example) return { ...node, statePreview: true, runDisabled: true, canResume: false }
    const media = example.media
      ? [{ assetId: '', name: '状态测试素材', kind: example.media, source: 'output' as const, mime: example.media === 'video' ? 'video/webm' : 'image/svg+xml', url: example.media === 'video' ? '/examples/task-state-video.webm' : '/examples/task-state-image.svg' }]
      : []
    return { ...node, ...example.view, statePreview: true, mediaItems: media, runDisabled: true, canResume: false }
  })
}

export const previewSectionChoices = taskStateSections.map(section => ({ value: `preview_group_${section.key}`, label: `${section.name}（${section.cases.length}）` }))
export function previewNoop() {}
export function preventPreviewAction(event: { preventDefault(): void; stopPropagation(): void }) { event.preventDefault(); event.stopPropagation() }

export const previewSelectionTools = { enabled: false, imageCount: 0, category: 'auto' as const, mode: false, onCategory: previewNoop, onToggle: previewNoop }
