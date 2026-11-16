export function updatedLabel(updatedAt: number, loading: boolean) {
  if (!updatedAt) return loading ? '正在检查…' : '尚未检查'
  const time = new Date(updatedAt).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })
  return loading ? `正在刷新 · 上次 ${time}` : `更新于 ${time}`
}
