// MAIN 世界只读核验空白会话；仅凭 DOM 不能区分已删除与尚未加载。
// 不创建会话、不加载消息列表、不提交生成。
export async function canvasSessionPage(payload) {
  const waiting = { ok: true, waiting: true }
  const url = payload?.sessionURL
  const visible = el => !!el?.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'
  const guard = () => {
    if (!/^https:\/\/www\.doubao\.com\/chat\/\d{1,64}$/.test(url || '') || location.href !== url) throw Error('page_changed')
    if ([...document.querySelectorAll('[class*="captcha"],[data-testid*="safety_authorization_dialog"]')].some(visible)) throw Error('verification')
    if ([...document.querySelectorAll('button,[role="button"]')].filter(visible).some(el => /^(登录|登录豆包|立即登录)$/.test((el.getAttribute('aria-label') || el.innerText || '').trim()))) throw Error('login')
  }
  try {
    guard()
    const chunks = globalThis.__LOADABLE_LOADED_CHUNKS__
    if (!Array.isArray(chunks)) return waiting
    let require
    chunks.push([[`mojian-session-${crypto.randomUUID()}`], {}, r => { require = r }])
    // 复用上传适配器已经核验的账号读取接口；接口变化不能判作会话删除。
    const accountOf = require?.('NE')?.a
    if (typeof accountOf !== 'function') return waiting
    const account = accountOf()
    if (!account) return waiting
    const current = () => { guard(); if (accountOf() !== account) throw Error('page_changed') }
    const cache = globalThis.__mojianCanvasSessionsV1 ||= new WeakMap()
    let saved = cache.get(require)
    if (!saved || require.m?.[saved.id] !== saved.factory) {
      const modules = Object.entries(require.m || {})
      if (modules.length > 20000) return waiting
      const candidates = modules.filter(([, factory]) => {
        const source = Function.prototype.toString.call(factory)
        return source.includes('"/im/conversation/info"') && source.includes('get_conv_info_uplink_body') && source.includes('get_conv_info_downlink_body')
      })
      if (!candidates.length || candidates.length > 8) return waiting
      const matches = new Map()
      for (const [id, factory] of candidates) {
        const exports = require(id), values = typeof exports === 'function' ? [exports] : Object.values(exports || {})
        if (values.length > 32) return waiting
        for (const api of values) if (typeof api === 'function') matches.set(api, { id, factory, api })
      }
      if (matches.size !== 1) return waiting
      saved = [...matches.values()][0]
      cache.set(require, saved)
    }
    // 同页、同账号、同地址合并有界只读请求，避免每轮准备反复查询。
    // 每页仅保留最近一次摘要，不收集其他账号或会话内容。
    if (!saved.probe || saved.probe.url !== url || saved.probe.account !== account || Date.now() >= saved.probe.expiresAt) {
      const probe = { url, account, expiresAt: Date.now() + 15000 }
      saved.probe = probe
      probe.result = (async () => {
        let timer
        try {
          current()
          const response = await Promise.race([
            saved.api({ conversation_id: url.split('/').at(-1), bot_id: '', ext: {}, conversation_type: 3, option: { need_bot_info: true } }, { ignoreResponseInterceptors: true }),
            new Promise(resolve => { timer = setTimeout(() => resolve(null), 8000) }),
          ])
          current()
          // 仅实测的“数据不存在”状态确认失效；HTTP 200、空页面、权限、
          // 登录错误和超时都不是会话不存在的证据。
          if (String(response?.code) === '712017001') return { ok: true, unavailable: true, reason: 'session_missing' }
          return waiting
        } catch { return waiting }
        finally { clearTimeout(timer) }
      })()
    }
    const result = await saved.probe.result
    current()
    return result
  } catch (error) {
    return ['page_changed', 'login', 'verification'].includes(error?.message) ? { ok: false, code: error.message } : waiting
  }
}
