import { inspectLoginDOM } from './cookies.mjs'

const timeout = () => Object.assign(new Error('check_timeout'), { code: 'check_timeout' })
export async function bounded(operation, milliseconds) {
  if (milliseconds <= 0) throw timeout()
  let timer
  try { return await Promise.race([operation(), new Promise((_, reject) => { timer = setTimeout(() => reject(timeout()), milliseconds) })]) }
  finally { clearTimeout(timer) }
}

export function isDoubaoPage(page) {
  try { const url = new URL(page.url()); return ['https://doubao.com', 'https://www.doubao.com'].includes(url.origin) }
  catch { return false }
}

// 检查页必须重新访问服务器，不能把旧页面的头像当成仍然登录的证据。
// 仅空白/新建检查页导航，不动已有画布及其草稿。
export async function checkLogin(context, { timeoutMs = 35000, stepMs = 5000, pollMs = 500, polls = 24, cleanupMs = 3000 } = {}) {
  const deadline = Date.now() + timeoutMs
  const run = (operation, maximum = stepMs) => bounded(operation, Math.min(maximum, deadline - Date.now()))
  let page, owned = false, ended = false, routed = false, stage = 'prepare_page'
  const filterResources = route => ['image', 'media', 'font'].includes(route.request().resourceType()) ? route.abort() : route.continue()
  const close = target => bounded(() => target.close(), cleanupMs).then(() => true, () => false)
  const inspect = async () => {
    const pages = context.pages().filter(p => !p.isClosed())
    page = pages.find(p => p.url() === 'about:blank')
    if (!page) {
      owned = true
      stage = 'new_page'
      page = await run(() => context.newPage().then(created => {
        // 创建响应迟到时只能清理这张检查页，不能继续导航或影响下一账号。
        if (ended) { void close(created); throw timeout() }
        return created
      }))
    }
    routed = true
    stage = 'resource_filter'
    await run(() => page.route('**/*', filterResources))
    stage = 'navigation'
    const response = await run(() => page.goto('https://www.doubao.com/chat', { waitUntil: 'domcontentloaded', timeout: Math.min(20000, Math.max(1, deadline - Date.now())) }), 20000)
    if (response && response.status() >= 400) return { status: 'network_error', reason: 'http_response' }
    let previous = '', status = 'unknown'
    stage = 'login_dom'
    for (let n = 0; n < polls; n++) {
      const current = await run(() => page.evaluate(inspectLoginDOM))
      if (current !== 'unknown' && current === previous) { status = current; break }
      previous = current
      await run(() => new Promise(resolve => setTimeout(resolve, pollMs)))
    }
    stage = 'cookies'
    const cookies = (await run(() => context.cookies())).filter(c => ['doubao.com', '.doubao.com', 'www.doubao.com', '.www.doubao.com'].includes(c.domain))
    return { status, cookies }
  }
  let result
  try { result = await inspect() }
  catch (error) { result = { status: 'network_error', reason: `${stage}_${error?.code === 'check_timeout' || error?.name === 'TimeoutError' ? 'timeout' : 'failed'}` } }
  finally {
    ended = true
    let cleaned = true
    if (owned && page) cleaned = await close(page)
    else if (routed && page) cleaned = await bounded(() => page.unroute('**/*', filterResources), cleanupMs).then(() => true, () => false)
    // 登录证据与页面回收分开：清理失败不推翻已经确认的结果，但必须回收浏览器。
    if (!cleaned) { result.recycleBrowser = true; result.cleanupReason = owned ? 'close_page' : 'clear_filter' }
  }
  return result
}
