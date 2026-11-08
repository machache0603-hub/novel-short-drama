// 后端统一响应格式的 fetch 封装:{ code, message, data },code 为 0 表示成功。
// 浏览器会话使用 HttpOnly Cookie，前端 JavaScript 不接触原始令牌。
import { adminViewAPIPath, isAdminView, isAllowedAdminViewMutation } from '../utils/adminView'
import { apiErrorMessage } from '../utils/siteErrors'
import { publicWorkflowResponse } from '../utils/workflowPublicErrors'
import { imageErrorCode, imageErrorMessage, type ImageErrorCode } from '../utils/imageErrors'

interface ApiEnvelope<T> {
  code: number
  message: string
  data: T
}

export class ApiError extends Error {
  readonly code: number
  readonly status: number
  readonly imageErrorCode?: ImageErrorCode
  constructor(code: number, status: number, message: string, imageCode?: ImageErrorCode) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.imageErrorCode = imageCode
  }
}

export async function request<T>(input: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase()
  if (isAdminView() && method !== 'GET' && !isAllowedAdminViewMutation(input, method)) {
    throw new Error('管理员查看模式为只读，不能修改用户内容或生成任务')
  }
  const requestInput = adminViewAPIPath(input)
  // FormData 需由浏览器自动生成 multipart 边界,不能手动指定 Content-Type
  const isForm = init?.body instanceof FormData
	let res: Response
  try {
		res = await fetch(requestInput, {
			...init,
			credentials: 'include',
			headers: {
				...(isForm ? {} : { 'Content-Type': 'application/json' }),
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
  if (body.code !== 0) {
    const imagePath = /\/nodes\/[^/]+\/image-generation(?:\/(?:pause|resume))?$/.test(input.split('?')[0])
    const code = imagePath ? imageErrorCode(body.message, (body.data as { errorCode?: unknown } | undefined)?.errorCode, body.code) : undefined
    throw new ApiError(body.code, res.status, code ? imageErrorMessage(code) : apiErrorMessage(body.code, body.message || '本站请求暂时无法完成，请稍后重试。'), code)
  }
  return publicWorkflowResponse(input, body.data)
}
