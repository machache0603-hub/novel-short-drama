import type { ApiVideoModel } from '../../../api/workflow'

export const CANVAS_VIDEO_PROTOCOL = 'doubao-canvas-workspace'
export const CANVAS_VIDEO_BATCH_MODE = 'canvas_protocol_batch'
export const CANVAS_VIDEO_BATCH_NOTICE = '画布协议批次请仅选择 DB3/DB4 任务，与其他通道分组发送。'
export const CANVAS_VIDEO_REFERENCE_NOTICE = '请更新此连接的 EXE 辅助程序或 Chrome 桥接扩展，并保持客户端在线以启用全能参考。'

export function isCanvasVideoModel(model?: { protocol?: string; ref?: string }) {
  return model?.protocol === CANVAS_VIDEO_PROTOCOL || !!model?.ref?.startsWith('canvas-protocol:')
}
export function isCanvasVideoRef(ref: string) { return ref.startsWith('canvas-protocol:') }
export function isCanvasVideoRun(runId: string) { return runId.startsWith('cv_') }
export function canvasVideoPaused(phase?: string) { return phase === 'canvas_attention' || phase === 'canvas_review' }
export function canvasVideoRuntimeLabel(runtime?: string) { return runtime === 'electron' ? 'EXE 辅助程序' : runtime === 'chrome' ? 'Chrome 桥接' : '本地客户端' }

export function canvasVideoSelectLabels(model: ApiVideoModel) {
  return { label: 'Seedance 2.0 Fast', badge: model.runtime === 'electron' ? 'EXE' : model.runtime === 'chrome' ? 'Chrome' : '画布协议', description: `${canvasVideoRuntimeLabel(model.runtime)} · ${model.connectionName || model.name}` }
}
export function canvasVideoConnection(site: string, code: string) { return JSON.stringify({ site, code }) }
export function canvasVideoOnline(lastSeen: string, checkedAt: number) {
  const seen = Date.parse(lastSeen)
  return Number.isFinite(seen) && checkedAt >= seen && checkedAt - seen < 90_000
}
