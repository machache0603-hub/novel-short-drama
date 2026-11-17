import { useSyncExternalStore } from 'react'
import { getWallet, streamWalletBalance, walletBalanceOf, type WalletAccount, type WalletBalance } from '../api/wallet'
import { isAdminView } from '../utils/adminView'

// 余额共享源：每个标签页只保持一条推送连接，画布余额和智能助手共用。
// - 服务器在余额变动时推送新值，不再定时读取；
// - 标签页切到后台时断开，切回时重连并立刻拿到当前余额；
// - 服务器不支持推送、连续断开，或处于管理员只读查看时，退回读取完整钱包：切回页面、恢复联网时立即读，另每 60 秒读一次兜底。
// 推送的余额只用于显示；提交前余额是否足够由服务器预留检查决定。

export interface BalanceFeedState { balance: WalletBalance | null; live: boolean; error: boolean }

const FALLBACK_MS = 60_000, RECONNECT_MS = 1_500, RETRY_MS = 60_000
let state: BalanceFeedState = { balance: null, live: false, error: false }
const listeners = new Set<() => void>(), changeListeners = new Set<() => void>()
let users = 0, stream: AbortController | null = null, failures = 0, pushOff = false, fetching = false
let fallbackTimer = 0, retryTimer = 0

function sameBalance(a: WalletBalance | null, b: WalletBalance | null) {
  return !!a && !!b && a.available === b.available && a.balance === b.balance && a.held === b.held && a.unpricedReviewCount === b.unpricedReviewCount
}
function publish(next: Partial<BalanceFeedState>) {
  const changed = next.balance !== undefined && !sameBalance(state.balance, next.balance)
  const merged = { ...state, ...next, balance: next.balance === undefined || (!changed && state.balance) ? state.balance : next.balance }
  if (merged.balance === state.balance && merged.live === state.live && merged.error === state.error) return
  state = merged
  listeners.forEach(listener => listener())
  if (changed) changeListeners.forEach(listener => listener())
}
/** 把已取得的完整钱包（如兑换后的返回）同步给共享源。 */
export function acceptWalletAccount(account: WalletAccount) {
  const balance = walletBalanceOf(account)
  if (balance) publish({ balance, error: false })
}
async function refresh() {
  if (fetching || !users || document.hidden) return
  fetching = true
  try { const balance = walletBalanceOf(await getWallet()); if (balance) publish({ balance, error: false }) }
  catch { publish({ error: true }) }
  finally { fetching = false }
}
function startFallback() {
  if (!fallbackTimer) fallbackTimer = window.setInterval(() => { void refresh() }, FALLBACK_MS)
  void refresh()
}
function stopFallback() { window.clearInterval(fallbackTimer); fallbackTimer = 0 }
function connect() {
  window.clearTimeout(retryTimer); retryTimer = 0
  if (!users || stream || document.hidden) return
  if (pushOff || isAdminView() || typeof ReadableStream === 'undefined') { startFallback(); return }
  const controller = new AbortController(); stream = controller
  streamWalletBalance(controller.signal, balance => { failures = 0; stopFallback(); publish({ balance, live: true, error: false }) }).then(result => {
    if (stream !== controller) return
    stream = null
    if (result === 'unsupported') { pushOff = true; publish({ live: false }); startFallback(); return }
    // 服务器按时断开：稍后重连，重连后立刻收到当前余额。
    retryTimer = window.setTimeout(connect, RECONNECT_MS)
  }, () => {
    if (stream !== controller) return
    stream = null; failures++
    publish({ live: false })
    if (failures >= 3) { startFallback(); retryTimer = window.setTimeout(() => { failures = 0; connect() }, RETRY_MS) }
    else retryTimer = window.setTimeout(connect, RECONNECT_MS * failures)
  })
}
function disconnect() {
  stream?.abort(); stream = null
  window.clearTimeout(retryTimer); retryTimer = 0
}
function onVisibility() {
  if (document.hidden) { disconnect(); return }
  if (fallbackTimer) void refresh()
  connect()
}
function onResume() {
  if (!state.live) void refresh()
  connect()
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  if (++users === 1) {
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', onResume)
    window.addEventListener('online', onResume)
    connect()
  }
  return () => {
    listeners.delete(listener)
    if (--users > 0) return
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('focus', onResume)
    window.removeEventListener('online', onResume)
    disconnect(); stopFallback(); failures = 0
  }
}
/** 余额数值变化时调用（用于余额面板打开时刷新流水）；返回取消函数。 */
export function subscribeBalanceChange(listener: () => void) {
  changeListeners.add(listener)
  return () => { changeListeners.delete(listener) }
}
/** 立即读取一次完整钱包（推送不可用时的“重试”）。 */
export function refreshBalance() { void refresh() }
export function useBalanceFeed() {
  return useSyncExternalStore(subscribe, () => state, () => state)
}
