// MAIN 世界只读核验空白会话；仅凭 DOM 不能区分已删除与尚未加载。
// 只读取当前会话的元数据与一页消息状态，不写入网页状态、不提交生成。
export async function canvasSessionPage(payload) {
  const waiting = { ok: true, waiting: true, ...(payload?.detailed ? { reason: 'session_probe_unavailable' } : {}) }
  const url = payload?.sessionURL
  const visible = el => !!el?.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'
  const guard = () => {
    if (!/^https:\/\/www\.doubao\.com\/chat\/\d{1,64}$/.test(url || '') || location.href !== url) throw Error('page_changed')
    if ([...document.querySelectorAll('[class*="captcha"],[data-testid*="safety_authorization_dialog"]')].some(visible)) throw Error('verification')
    if ([...document.querySelectorAll('button,[role="button"]')].filter(visible).some(el => /^(登录|登录豆包|立即登录)$/.test((el.getAttribute('aria-label') || el.innerText || '').trim()))) throw Error('login')
  }
  try {
    guard()
    const { require, accountOf } = globalThis.__mojianPageRuntimeV1.get()
    if (typeof accountOf !== 'function') return waiting
    const account = accountOf()
    if (!account) return waiting
    const current = () => { guard(); if (accountOf() !== account) throw Error('page_changed') }
    const cache = globalThis.__mojianCanvasSessionsV2 ||= new WeakMap()
    let saved = cache.get(require)
    const validAPI = value => value && require.m?.[value.id] === value.factory
    const resolveAPI = (endpoint, uplink, downlink) => {
      const modules = Object.entries(require.m || {})
      if (modules.length > 20000) return null
      const candidates = modules.filter(([, factory]) => {
        const source = Function.prototype.toString.call(factory)
        return source.includes(`"${endpoint}"`) && source.includes(uplink) && source.includes(downlink)
      })
      if (!candidates.length || candidates.length > 8) return null
      const matches = new Map()
      for (const [id, factory] of candidates) {
        const exports = require(id), values = typeof exports === 'function' ? [exports] : Object.values(exports || {})
        if (values.length > 32) return null
        for (const api of values) if (typeof api === 'function') matches.set(api, { id, factory, api })
      }
      return matches.size === 1 ? [...matches.values()][0] : null
    }
    if (!validAPI(saved?.metadata) || (saved.chain && !validAPI(saved.chain))) {
      const metadata = resolveAPI('/im/conversation/info', 'get_conv_info_uplink_body', 'get_conv_info_downlink_body')
      if (!metadata) return waiting
      saved = { metadata }
      cache.set(require, saved)
    }
    // 同页、同账号、同地址合并有界只读请求，避免每轮准备反复查询。
    // 每页仅保留最近一次摘要，不收集其他账号或会话内容。
    const checkChain = payload.checkChain !== false
    if (!saved.probe || saved.probe.url !== url || saved.probe.account !== account || saved.probe.checkChain !== checkChain || Date.now() >= saved.probe.expiresAt) {
      const probe = { url, account, checkChain, expiresAt: Date.now() + 15000 }
      saved.probe = probe
      probe.result = (async () => {
        let timer, rejected = false
        try {
          current()
          // 元数据和消息核验共用 8 秒预算；响应内容只用于即时判断，不缓存正文。
          const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(null), 8000) })
          const conversationID = url.split('/').at(-1)
          const read = (api, body) => Promise.race([api(body, { ignoreResponseInterceptors: true }), timeout])
          const response = await read(saved.metadata.api, { conversation_id: conversationID, bot_id: '', ext: {}, conversation_type: 3, option: { need_bot_info: true } })
          current()
          // 仅实测的“数据不存在”状态确认失效；HTTP 200、空页面、权限、
          // 登录错误和超时都不是会话不存在的证据。
          if (String(response?.code) === '712017001') return { ok: true, unavailable: true, reason: 'session_missing' }
          if (String(response?.code) !== '0' || response?.data?.conversation_info?.conversation_id !== conversationID) return waiting
          if (!checkChain) return { ok: true, valid: true }
          saved.chain ||= resolveAPI('/im/chain/single', 'pull_singe_chain_uplink_body', 'pull_singe_chain_downlink_body')
          if (!saved.chain) return waiting
          const chain = await read(saved.chain.api, { conversation_id: conversationID, anchor_index: Number.MAX_SAFE_INTEGER, conversation_type: 3, direction: 1, limit: 20,
            ext: {}, filter: { index_list: [] }, evaluate_ab_params: '', evaluate_common_params: '', option: { lazy_load_strategy: 0 } })
          current()
          // 实测的消息链拒绝不是“会话已删除”。同账号同地址两次独立检查
          // 均明确拒绝，才认定当前无法读取；网络、权限与未知错误仍等待。
          if (String(chain?.code) === '0' && payload.detailed) return { ok: true, valid: true, readable: true }
          if (String(chain?.code) !== '712017004') return waiting
          const previous = saved.rejected
          const consecutive = previous?.url === url && previous.account === account && Date.now() - previous.at < 60000
          saved.rejected = { url, account, at: Date.now() }
          rejected = true
          if (consecutive) return { ok: true, unavailable: true, reason: 'session_unreadable' }
          return waiting
        } catch { return waiting }
        finally { clearTimeout(timer); if (!rejected) saved.rejected = null }
      })()
    }
    const result = await saved.probe.result
    current()
    // 核验期间若消息或画布已经挂载，优先交回 DOM 重新确认，不能清理缓存。
    if (result.unavailable && !payload.confirmUnready && [...document.querySelectorAll('[role="application"][aria-label="无限画布"],[data-testid="send_message"],[data-testid="receive_message"],[data-message-author-role]')].some(visible)) {
      saved.rejected = null; saved.probe = null
      return waiting
    }
    return result
  } catch (error) {
    return ['page_changed', 'login', 'verification'].includes(error?.message) ? { ok: false, code: error.message } : waiting
  }
}
