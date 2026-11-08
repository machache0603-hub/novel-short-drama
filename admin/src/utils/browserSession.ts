import type { HostedSession } from '../api/browserHost'

const labels: Record<string, string> = { valid: '登录可用', expired: '登录已失效', verification: '需要网页验证', unchecked: '待检查', checking: '检查中', network_error: '网络异常，稍后重查', unknown: '暂未识别登录状态' }
export function sessionLabel(session?: HostedSession) {
  const label = labels[session?.status ?? 'unchecked'] ?? '待检查'
  return session?.checkRequested ? `${label} · 已排队检查` : label
}
export function checkedLabel(session?: HostedSession) { return session?.checkedAt ? new Date(session.checkedAt).toLocaleString('zh-CN', { hour12: false }) : '尚未检查' }
