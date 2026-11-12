import { canvasReasons } from './canvas-diagnostics.js'

const notices = {
  node_component_unavailable: '当前视频节点组件尚未就绪，其他任务可继续准备；请核对原节点后继续检查',
  node_draft_conflict: '当前视频节点的名称、正文、参考图或参数与任务不一致，请核对原节点后继续检查',
  node_creation_unconfirmed: '视频节点创建结果待核对，尚未提交生成；请保留原画布后继续检查',
  direct_reference_adapter: '素材上传准备失败，无需手动授权，请保留原页面后继续检查', direct_reference_auth: '本次素材上传授权未确认，请检查个人账号页面', direct_reference_upload: '服务器素材上传结果待核对，未通过本机重新上传',
  reference_download: '参考图读取失败，请检查网络后继续', reference_timeout: '参考图读取超时，请检查网络后继续',
  reference_size: '参考图超过本站单张 30MiB 限额', reference_decode: '参考图无法解码，请检查图片文件',
  reference_transfer: '参考图传输未完成，可继续检查原节点', reference_upload: '参考图上传尚未确认，请在原节点核对后继续检查',
  editor_not_ready: '豆包画布输入框尚未就绪，请点击“打开执行窗口”，待输入框加载后再点击“继续检查”', page_connection: '扩展与任务页面通信中断，请打开执行窗口后继续检查',
  execution_window: '执行窗口已关闭或无法确认，请点击“打开执行窗口”后继续检查，原任务已保留',
  window_minimized: '执行窗口已最小化，当前步骤需要打开新页面，请点击“打开执行窗口”后继续检查',
  controls_not_ready: '豆包画布控件尚未就绪，请打开执行窗口核对后继续检查，原任务已保留',
  preparation_storage: '浏览器未能保存准备进度，请检查存储空间', connection: '网站连接暂时中断，请检查网络后继续',
}
const stages = { 'read-reference': '读取参考图', 'decode-reference': '检查参考图文件', 'transfer-reference': '传输参考图', 'upload-reference': '上传参考图', 'check-reference': '确认参考图上传', 'direct-metadata': '服务器检查素材', 'direct-prepare': '准备素材上传', 'direct-upload': '服务器直传素材', 'direct-commit': '确认素材上传', 'direct-bind': '关联任务参考图' }
stages['prepare-native-draft'] = '准备并核对节点草稿'
export function preparationStatus(local, job) {
  const p = local?.preparation || job?.preparation
  if (canvasReasons[p?.reason]) return `${canvasReasons[p.reason]}${p.reloadCount ? '；已自动刷新原页面一次' : ''}${local?.errorCode || job?.phase === 'attention' ? '，请核对原页面后继续检查' : '，正在自动恢复原页面'}`
  if ((local?.errorCode || job?.errorCode) === 'uncertain' && !local?.intent && !job?.submissionStarted && ['create-node', 'recover-node'].includes(p?.step)) return notices.node_creation_unconfirmed
  const message = notices[local?.errorCode || job?.errorCode] || (!local?.errorCode && (p?.step === 'shared-reference' ? '等待共享参考图' : stages[p?.step]))
  if (!message) return ''
  const prefix = p?.referenceNumber ? `第 ${p.referenceNumber}/${job.references?.length || p.referenceNumber} 张参考图 · ` : ''
  const bytes = !local?.errorCode && p?.receivedBytes ? `（已读取 ${(p.receivedBytes / 1048576).toFixed(1)} MB${p.totalBytes ? ` / ${(p.totalBytes / 1048576).toFixed(1)} MB` : ''}）` : ''
  return prefix + message + bytes
}
