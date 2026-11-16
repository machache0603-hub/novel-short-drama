// 后端统一响应格式的 fetch 封装:{ code, message, data },code 为 0 表示成功。
// 浏览器会话使用 HttpOnly Cookie，前端 JavaScript 不接触原始令牌。

interface ApiEnvelope<T> {
  code: number
  message: string
  data: T
}

// 后端按统一响应格式返回的业务错误；status 为 HTTP 状态码。
export class ApiError extends Error {
  readonly code: number
  readonly status: number
  constructor(code: number, message: string, status = 0) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
  }
}

// 响应不是统一 JSON 格式（例如路由未注册时的纯文本 404）。
export class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'HttpError'
    this.status = status
  }
}

// 契约接口尚未由后端实现：路由未注册（纯文本 404/405）或后端显式返回 501。
export function isNotIntegrated(error: unknown): boolean {
  if (error instanceof HttpError) return error.status === 404 || error.status === 405 || error.status === 501
  return error instanceof ApiError && error.status === 501
}

export function errorMessage(error: unknown, fallback = '操作失败，请稍后重试'): string {
  return error instanceof Error && error.message ? error.message : fallback
}

export async function request<T>(input: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(input, {
      ...init,
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers as Record<string, string> | undefined),
      },
    })
  } catch {
    throw new Error('无法连接服务器')
  }

  let body: ApiEnvelope<T>
  try {
    body = (await res.json()) as ApiEnvelope<T>
  } catch {
    throw new HttpError(res.status, `服务器响应异常(HTTP ${res.status})`)
  }
  if (res.status === 401 || (res.status === 403 && body.code === 10005)) {
    window.dispatchEvent(new Event('admin-session-expired'))
  }
  if (body.code !== 0) {
    throw new ApiError(body.code, body.message || `请求失败(HTTP ${res.status})`, res.status)
  }
  return body.data
}
