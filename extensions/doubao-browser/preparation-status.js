const notices = {
  reference_download: '参考图读取失败，请检查网络后继续', reference_timeout: '参考图读取超时，请检查网络后继续',
  reference_size: '参考图超过本站单张 30MiB 限额', reference_decode: '参考图无法解码，请检查图片文件',
  reference_transfer: '参考图传输未完成，可继续检查原节点', reference_upload: '参考图上传尚未确认，请在原节点核对后继续检查',
  editor_not_ready: '视频输入框尚未就绪，继续检查会重新激活原页面', page_connection: '扩展与任务页面通信中断，请打开原页面后继续检查',
  preparation_storage: '浏览器未能保存准备进度，请检查存储空间', connection: '网站连接暂时中断，请检查网络后继续',
}
const stages = { 'read-reference': '读取参考图', 'decode-reference': '检查参考图文件', 'transfer-reference': '传输参考图', 'upload-reference': '上传参考图', 'check-reference': '确认参考图上传' }
export function preparationStatus(local, job) {
  const p = local?.preparation || job?.preparation
  const message = notices[local?.errorCode] || (!local?.errorCode && stages[p?.step])
  if (!message) return ''
  const prefix = p?.referenceNumber ? `第 ${p.referenceNumber}/${job.references?.length || p.referenceNumber} 张参考图 · ` : ''
  const bytes = !local?.errorCode && p?.receivedBytes ? `（已读取 ${(p.receivedBytes / 1048576).toFixed(1)} MB${p.totalBytes ? ` / ${(p.totalBytes / 1048576).toFixed(1)} MB` : ''}）` : ''
  return prefix + message + bytes
}
