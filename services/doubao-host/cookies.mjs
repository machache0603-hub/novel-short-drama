import { createHash } from 'node:crypto'

const fail = code => Object.assign(new Error(code), { code })
const domains = new Set(['doubao.com', '.doubao.com', 'www.doubao.com', '.www.doubao.com'])
const authNames = new Set(['sessionid', 'sessionid_ss', 'sid_tt'])
const digest = value => createHash('sha256').update(value).digest('hex')
// 浏览器 Cookie 的秒数可带小数；返回网站的毫秒摘要必须符合 Go int64。
const integerTimestamp = value => Number.isFinite(value) && value > 0 && value <= Number.MAX_SAFE_INTEGER ? Math.trunc(value) : 0

// Cookie-Editor / Playwright JSON，以及浏览器复制的 Cookie 请求头。
// 不接收其他网站、脚本、URL 或本地路径，错误不带原始输入。
export function parseCookies(input) {
  if (Buffer.byteLength(JSON.stringify(input) || '') > 256 * 1024) throw fail('cookie_size')
  let value = input
  if (typeof value === 'string') {
    value = value.trim()
    if (/^[\[{]/.test(value)) { try { value = JSON.parse(value) } catch { throw fail('cookie_format') } }
    else {
      if (/[\r\n]/.test(value)) throw fail('cookie_format')
      value = value.replace(/^Cookie:\s*/i, '').split(';').filter(p => p.trim()).map(part => {
        const i = part.indexOf('=')
        if (i < 1) throw fail('cookie_format')
        return { name: part.slice(0, i).trim(), value: part.slice(i + 1).trim(), domain: '.doubao.com', path: '/', secure: true, httpOnly: true }
      })
    }
  }
  if (value && !Array.isArray(value) && Array.isArray(value.cookies)) value = value.cookies
  if (!Array.isArray(value) || value.length < 1 || value.length > 200) throw fail('cookie_format')
  const seen = new Set()
  const cookies = value.map(c => {
    if (!c || typeof c !== 'object' || Array.isArray(c) || typeof c.name !== 'string' || !/^[!#$%&'*+.^_`|~0-9a-zA-Z-]{1,256}$/.test(c.name) || typeof c.value !== 'string' || c.value.length > 8192 || /[\x00-\x1f\x7f]/.test(c.value)) throw fail('cookie_format')
    if (!domains.has(c.domain)) throw fail('cookie_domain')
    const domain = c.hostOnly === true ? c.domain.replace(/^\./, '') : c.domain
    const path = c.path ?? '/'
    if (typeof path !== 'string' || !path.startsWith('/') || path.length > 1024 || /[\x00-\x20\x7f;]/.test(path)) throw fail('cookie_format')
    for (const key of ['secure', 'httpOnly', 'session', 'hostOnly']) if (c[key] !== undefined && typeof c[key] !== 'boolean') throw fail('cookie_format')
    const site = { no_restriction: 'None', none: 'None', lax: 'Lax', strict: 'Strict', unspecified: undefined }[String(c.sameSite ?? 'unspecified').toLowerCase()]
    if (c.sameSite && !['no_restriction', 'none', 'lax', 'strict', 'unspecified'].includes(String(c.sameSite).toLowerCase())) throw fail('cookie_format')
    const cookie = { name: c.name, value: c.value, domain, path, secure: c.secure ?? true, httpOnly: c.httpOnly ?? false }
    if (site) cookie.sameSite = site
    if (site === 'None' && !cookie.secure) throw fail('cookie_format')
    const expires = c.expirationDate ?? c.expires
    if (c.session !== true && expires !== undefined && expires !== -1) {
      if (typeof expires !== 'number' || !Number.isFinite(expires) || expires < 0 || expires > 253402300799) throw fail('cookie_format')
      cookie.expires = expires
    }
    if (c.partitionKey != null) {
      const key = typeof c.partitionKey === 'string' ? c.partitionKey : c.partitionKey.topLevelSite
      if (key !== 'https://doubao.com' && key !== 'https://www.doubao.com') throw fail('cookie_domain')
      cookie.partitionKey = key
    }
    const identity = JSON.stringify([cookie.name, domain, path, cookie.partitionKey])
    if (seen.has(identity)) throw fail('cookie_duplicate_key')
    seen.add(identity)
    return cookie
  })
  const fingerprints = [...new Set(cookies.filter(c => (authNames.has(c.name) || c.name === 'uid_tt') && c.value).map(c => digest(`${c.name === 'uid_tt' ? 'user' : 'session'}:${c.value}`)))]
  // 未识别的登录格式仍允许检查，但同一份 Cookie 不可重复建账号。
  fingerprints.push(digest(JSON.stringify([...cookies].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))))))
  const expirations = cookies.filter(c => authNames.has(c.name) && c.expires > 0).map(c => integerTimestamp(c.expires * 1000))
  return { cookies, fingerprints, hash: digest(JSON.stringify(cookies)), expiresAt: expirations.length ? Math.min(...expirations) : 0 }
}

export function sessionSummary(session = {}) {
  return { revision: session.revision || 0, source: session.source || 'browser', status: session.status || 'unchecked', cookieCount: session.cookies?.length || 0,
    updatedAt: integerTimestamp(session.updatedAt), checkedAt: integerTimestamp(session.checkedAt), expiresAt: integerTimestamp(session.expiresAt), checkRequested: Boolean(session.checkRequested), nextCheckAt: integerTimestamp(session.nextCheckAt) }
}

// 只使用页面明确的登录/验证状态。缺少“登录”按钮不等于登录成功。
export function inspectLoginDOM() {
  const visible = e => !!e && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0 && getComputedStyle(e).visibility !== 'hidden'
  if ([...document.querySelectorAll('[class*="captcha"],[data-testid*="safety_authorization_dialog"]')].some(visible)) return 'verification'
  const buttons = [...document.querySelectorAll('button,[role="button"]')].filter(visible)
  if (buttons.some(e => /^(登录|登录豆包|立即登录|登录\/注册|登录或注册)$/.test((e.innerText || e.getAttribute('aria-label') || '').trim()))) return 'expired'
  const account = document.querySelector('[data-sidebar-footer-account-menu] [data-testid="chat_header_avatar_button"]')
  const button = account?.closest('button,[role="button"]')
  if (visible(account) && button?.innerText.trim() && !/登录|注册/.test(button.innerText)) return 'valid'
  // 当前工作版侧栏：账户按钮与设置入口同时存在，账户按钮包含头像和非空昵称。
  const settings = document.querySelector('[data-testid="sidebar_footer_setting_entry"]')
  const footer = settings?.parentElement
  if (visible(settings) && footer && [...footer.querySelectorAll('button,[role="button"]')].some(e => visible(e) && e !== settings && e.querySelector('img') && (e.innerText || '').trim() && !/登录|注册/.test(e.innerText))) return 'valid'
  return 'unknown'
}
