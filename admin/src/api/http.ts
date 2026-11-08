// 后端统一响应格式的 fetch 封装:{ code, message, data },code 为 0 表示成功。
// 浏览器会话使用 HttpOnly Cookie，前端 JavaScript 不接触原始令牌。

interface ApiEnvelope<T> {
  code: number
  message: string
  data: T
}

export class ApiError extends Error {
  readonly code: number
  constructor(code: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.code = code
  }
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
    throw new Error(`服务器响应异常(HTTP ${res.status})`)
  }
  if (res.status === 401 || (res.status === 403 && body.code === 10005)) {
    window.dispatchEvent(new Event('admin-session-expired'))
  }
  if (body.code !== 0) {
    throw new ApiError(body.code, body.message || `请求失败(HTTP ${res.status})`)
  }
  return body.data
}
