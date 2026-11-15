import type { NodeRun, RunStatus } from './types'
import { canvasVideoPaused } from './videoExecutionAdapters'
import { validGenerationEstimate, type GenerationEstimate } from '../../../../../packages/canvas-protocol/generation-estimate.ts'

const stages: Record<string, string> = {
  queued: '等待执行', preparing: '准备参考素材', provider_queue: '等待处理',
  submitting: '正在提交请求', accepted: '排队中', generating: '生成中',
  prepared: '已准备，等待整批', verified: '已核对，等待发送',
  downloading: '正在下载成片', saving: '正在保存视频', done: '视频已完成',
  browser_attention: '等待浏览器确认',
  browser_canvas_adapter: '视频提交尚未接通，已暂停',
  browser_login: '请在豆包网页登录', browser_verification: '请在豆包网页完成验证',
  browser_parameters: '网页参数不匹配，请核对', browser_page_changed: '请检查个人账号页面',
  browser_uncertain: '提交待确认，请勿重复生成', browser_download: '视频回传待重试',
  browser_download_timeout: '成片传输已暂停', browser_download_permission: '等待成片下载授权', browser_result_parameters: '成片参数待核对',
  browser_disconnected: '等待浏览器重新连接', browser_generation: '请检查个人账号任务',
  canvas_queued: '视频生成中', canvas_preparing: '视频生成中', canvas_submitting: '视频生成中',
  canvas_accepted: '视频生成中', canvas_generating: '视频生成中', canvas_downloading: '视频生成中',
  canvas_saving: '视频生成中', canvas_review: '提交结果待核对', canvas_attention: '客户端需要处理',
}

export type VideoProgressKind = 'stage' | 'browser' | 'indeterminate' | 'upload'
export interface VideoProgressView { value?: number; label: string; kind?: VideoProgressKind; compact?: boolean; generationEstimate?: GenerationEstimate }

const canvasActivePhases = new Set(['canvas_queued', 'canvas_preparing', 'canvas_submitting', 'canvas_accepted', 'canvas_generating', 'canvas_downloading', 'canvas_saving'])

export function videoGenerationProgress(state: NodeRun | undefined, runStatus: RunStatus): VideoProgressView | undefined {
  if (!state) return undefined
  if (videoTaskPaused(state, runStatus)) return undefined
  if (state.status === 'done') return state.outputAssetId ? { value: 100, label: stages.done } : undefined
  if (runStatus !== 'running' || !['queued', 'running'].includes(state.status)) return undefined
  const progress = state.videoProgress
  if (progress && canvasActivePhases.has(progress.phase)) {
    if (progress.phase === 'canvas_generating' && progress.kind === 'browser' && Number.isFinite(progress.progress) && progress.progress >= 0 && progress.progress <= 100) {
      const estimate = { key: progress.generationStartedAt ?? '', elapsedMs: progress.generationElapsedMs ?? -1, averageMs: progress.generationAverageMs ?? 0 }
      return { value: progress.progress, label: '视频生成中', kind: 'browser', compact: true, ...(validGenerationEstimate(estimate) ? { generationEstimate: estimate } : {}) }
    }
    if (['canvas_queued', 'canvas_preparing'].includes(progress.phase) && progress.kind === 'upload') {
      const count = /^上传素材 (\d+)\/(\d+)$/.exec(progress.label ?? '')
      const done = Number(count?.[1]), total = Number(count?.[2])
      if (count && total >= 1 && total <= 11 && done >= 0 && done <= total) {
        return { value: done * 100 / total, label: `上传素材 ${done}/${total}`, kind: 'upload', compact: true }
      }
    }
    // Older saved labels may still name the provider or implementation. Active
    // cards use the same neutral presentation after a refresh.
    return { label: '视频生成中', kind: 'indeterminate', compact: true }
  }
  if (progress?.kind === 'browser' && progress.phase === 'generating') {
    return Number.isFinite(progress.progress) && progress.progress >= 0 && progress.progress <= 100
      ? { value: progress.progress, label: progress.progress === 100 ? '等待成片就绪' : stages.generating, kind: 'browser' }
      : { label: stages.generating, kind: 'indeterminate' }
  }
  if (progress?.kind === 'indeterminate' && stages[progress.phase]) {
    return { label: progress.label || stages[progress.phase], kind: 'indeterminate' }
  }
  if (progress?.kind === 'stage' && stages[progress.phase] && Number.isFinite(progress.progress)) {
    return { value: Math.max(0, Math.min(99, Math.round(progress.progress))), label: progress.label || stages[progress.phase] }
  }
  // Older in-flight runs have no progress field. Only use states already reported by the provider.
  if (state.usage?.taskId) {
    if (state.usage.status === 'succeeded') return { value: 80, label: stages.downloading }
    if (state.usage.status === 'running') return { value: 35, label: stages.generating }
    if (state.usage.status === 'queued') return { value: 20, label: stages.accepted }
  }
  return state.status === 'queued' ? { value: 0, label: stages.queued } : { value: 5, label: '正在处理请求' }
}

// These phases are emitted only after the browser worker has stopped automatic
// actions. Older servers persisted them as running + a fixed 10% milestone.
export function videoTaskPaused(state: { status: string; videoProgress?: { phase: string } } | undefined, runStatus: RunStatus) {
  return runStatus === 'running' && (state?.status === 'running' || state?.status === 'queued')
    && (!!state.videoProgress?.phase.startsWith('browser_') || canvasVideoPaused(state.videoProgress?.phase))
}

const pauseReasons: Record<string, string> = {
  canvas_review: '提交结果尚未确认。请在原客户端核对任务，再点击“继续核对”；不会重新提交生成。',
  canvas_attention: '请在对应的 EXE 辅助程序或 Chrome 桥接页面处理登录、验证或连接问题，再继续核对原任务。',
  browser_canvas_adapter: '画布已就绪，视频提交与回传尚未接通。可结束本次任务后重新测试。',
  browser_login: '个人账号需要登录。请在浏览器中登录后，使用扩展继续检查。',
  browser_verification: '个人账号需要验证。请在浏览器中完成验证后，使用扩展继续检查。',
  browser_parameters: '当前账号未能使用所选模型或参数。请打开个人账号页面核对，或结束本次任务后选择可用模型并重试。',
  browser_page_changed: '未能识别个人账号页面控件。请使用扩展继续检查，或结束本次任务后重试。',
  browser_uncertain: '尚未确认请求是否已提交，请先检查个人账号中的任务，避免重复生成。',
  browser_download: '视频回传未完成。请使用扩展继续检查，避免重新生成。',
  browser_download_timeout: '成片传输长时间没有进展，已暂停。请在扩展中继续检查，只恢复回传，不会重新生成。',
  browser_download_permission: '请打开浏览器扩展，点击“允许视频下载”后继续；无需重新生成。',
  browser_result_parameters: '成片时长、画幅或分辨率与请求不一致，请核对原视频后继续回传。',
  browser_disconnected: '浏览器连接已断开。请重新连接后继续检查，或结束本次任务。',
  browser_generation: '个人账号任务需要处理。请检查任务结果，或结束本次任务。',
}

export function videoPauseReason(phase?: string, label?: string) {
  return label || pauseReasons[phase ?? ''] || '请在浏览器扩展中继续检查，或结束本次任务后重新发送。'
}
