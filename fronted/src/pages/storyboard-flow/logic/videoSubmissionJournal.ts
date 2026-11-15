export interface PendingVideoSubmission { submissionId: string; nodeId: string; createdAt: number }
interface StorageLike { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void; key(index: number): string | null; length: number }
const PREFIX = 'mojian-video-submission-v1:'

export class VideoSubmissionPendingError extends Error {
  constructor(message = '提交回执尚待核对。再次点击发送只会查询原提交，不会重复生成。') { super(message); this.name = 'VideoSubmissionPendingError' }
}

// 持久身份冲突、编号复用和未知回执不能被普通 HTTP 409 当作“尚未提交”；60055明确拒绝本次新编号。
export function definiteVideoSubmissionRejection(code: number, status: number) {
  return status >= 400 && status < 500 && ![60052, 60054, 60056].includes(code)
}

// 只保存待核对编号，不保存提示词、素材内容或认证信息；不同用户、画布和节点隔离。
export function createVideoSubmissionJournal(userId: number, storage: StorageLike, namespace = PREFIX) {
  const userPrefix = `${namespace}${userId}:`
  const prefix = (workflowId: string) => `${userPrefix}${encodeURIComponent(workflowId)}:`
  const key = (workflowId: string, nodeId: string) => `${prefix(workflowId)}${encodeURIComponent(nodeId)}`
  function read(workflowId: string, nodeId: string): PendingVideoSubmission | undefined {
    try {
      const raw = storage.getItem(key(workflowId, nodeId))
      if (raw == null) return undefined
      const value: unknown = JSON.parse(raw)
      if (typeof value !== 'object' || value == null || !('submissionId' in value) || !('nodeId' in value) || !('createdAt' in value)
        || typeof value.submissionId !== 'string' || !/^[a-zA-Z0-9_-]{8,128}$/.test(value.submissionId) || value.nodeId !== nodeId || typeof value.createdAt !== 'number' || !Number.isSafeInteger(value.createdAt)) throw new Error()
      return value as PendingVideoSubmission
    } catch { throw new VideoSubmissionPendingError('本机原提交记录无法读取，已停止新提交。请保留此页面并检查浏览器存储。') }
  }
  return {
    read,
    list(workflowId: string) {
      const records: PendingVideoSubmission[] = []
      for (let i = 0; i < storage.length; i++) {
        const item = storage.key(i)
        if (!item?.startsWith(prefix(workflowId))) continue
        try {
          const nodeId = decodeURIComponent(item.slice(prefix(workflowId).length)), value = read(workflowId, nodeId)
          if (value) records.push(value)
        } catch { /* 保留损坏的原记录；它不阻止其他节点只读核对，直接操作该节点仍会明确拦截。 */ }
      }
      return records
    },
    begin(workflowId: string, nodeId: string, submissionId: string) {
      const previous = read(workflowId, nodeId)
      if (previous) return previous
      const value: PendingVideoSubmission = { submissionId, nodeId, createdAt: Date.now() }
      try {
        storage.setItem(key(workflowId, nodeId), JSON.stringify(value))
        if (read(workflowId, nodeId)?.submissionId !== submissionId) throw new Error()
      } catch { throw new VideoSubmissionPendingError('无法保存本次提交编号，任务尚未发送。请检查浏览器存储后重试。') }
      return value
    },
    clear(workflowId: string, nodeId: string, submissionId: string) {
      if (read(workflowId, nodeId)?.submissionId === submissionId) storage.removeItem(key(workflowId, nodeId))
    },
  }
}

// 图片受理编号与视频分开保存：同一节点 ID 或相同编号在两类任务间互不命中。
const IMAGE_PREFIX = 'mojian-image-submission-v1:'
export function createImageSubmissionJournal(userId: number, storage: StorageLike) {
  return createVideoSubmissionJournal(userId, storage, IMAGE_PREFIX)
}
