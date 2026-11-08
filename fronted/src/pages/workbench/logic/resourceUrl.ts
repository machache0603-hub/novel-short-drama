import { isAdminView } from '../../../utils/adminView'

// 链接和图片保留 Markdown 常用的相对路径；显式协议只放行网页、邮件与图片 data URL。
// 这样既不会把 ./images/a.png 重写为当前站点绝对地址，也不会留下 javascript: 等活动协议。
export function safeResourceUrl(raw: string, image = false): string | null {
  const value = raw.trim()
  if (!value || Array.from(value).some((char) => {
    const code = char.charCodeAt(0)
    return code <= 31 || code === 127
  })) return null
  if (image && /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z\d+/=\s]+$/i.test(value)) return value
  if (image && isAdminView()) {
    try {
      if (new URL(value, window.location.href).origin !== window.location.origin) return null
    } catch { return null }
  }
  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(value)
  if (!scheme) return value
  const protocol = scheme[1].toLowerCase()
  if (protocol === 'http' || protocol === 'https') return value
  if (!image && protocol === 'mailto') return value
  return null
}
