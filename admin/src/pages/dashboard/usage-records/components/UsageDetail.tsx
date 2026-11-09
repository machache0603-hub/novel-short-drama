import type { UsageRecord } from '../../../../api/usageRecords'
import { kindLabel, receiptFields, statusLabel, usageDuration, usageTime } from '../logic/format'
import styles from '../styles/usageRecords.module.css'
import UsageProgress from './UsageProgress'

interface Props {
  record: UsageRecord | null
  busy: boolean
  error: string
  copied: string
  checkedAt: number
  setDialogEl: (el: HTMLDialogElement | null) => void
  onClose: () => void
  onRefresh: () => void
  onCopy: () => void
  actionBusy: boolean
  refundConfirm: boolean
  onRetryDelivery: () => void
  onRefundDelivery: () => void
  onCancelRefund: () => void
}

export default function UsageDetail({ record, busy, error, copied, checkedAt, setDialogEl, onClose, onRefresh, onCopy, actionBusy, refundConfirm, onRetryDelivery, onRefundDelivery, onCancelRefund }: Props) {
  return (
    <dialog className={styles.dialog} ref={setDialogEl} onCancel={onClose} aria-labelledby="usage-detail-title">
      <header className={styles.detailHeader}>
        <div><small>REQUEST DETAIL</small><h2 id="usage-detail-title">请求详情</h2></div>
        <div className={styles.actions}><button onClick={onRefresh} disabled={busy}>刷新详情</button><button autoFocus onClick={onClose} aria-label="关闭请求详情">关闭</button></div>
      </header>
      <div className={styles.detailBody}>
        {error && <p className={styles.error} role="alert">{error}</p>}
        {busy && !record && <p className={styles.empty} role="status">正在读取请求日志…</p>}
        {record && <>
          <div className={styles.requestHeading}><span className={styles.status} data-status={record.status}>{statusLabel(record.status)}</span><span>{kindLabel(record.kind)}</span><h3>{record.title}</h3></div>
          <div className={styles.copyRow}><code>{record.id}</code><button onClick={onCopy}>复制编号</button><span role="status">{copied}</span></div>
          {record.historical && <p className={styles.notice}>历史导入记录：仅包含当时保存的数据，部分时间、费用和日志可能缺失。</p>}
          {record.progress && <section className={styles.detailSection}><h3>当前进度</h3><UsageProgress record={record} checkedAt={checkedAt} expanded /></section>}
          {record.error && !record.progress && <section className={styles.failure}><h3>失败 / 中断原因</h3><p>{record.error}</p></section>}
          <dl className={styles.facts}>
            <div><dt>请求用户</dt><dd>{record.userName || '未命名用户'} · #{record.userId}</dd></div>
            <div><dt>模型</dt><dd>{record.model || '未选择'}</dd></div>
            <div><dt>提交时间</dt><dd>{usageTime(record.createdAt)}</dd></div>
            <div><dt>执行开始</dt><dd>{usageTime(record.startedAt)}</dd></div>
            <div><dt>结束时间</dt><dd>{usageTime(record.finishedAt)}</dd></div>
            <div><dt>总耗时（含排队）</dt><dd>{usageDuration(record)}</dd></div>
            <div><dt>最后调用服务商</dt><dd>{record.provider || '未记录'}</dd></div>
            <div><dt>上游任务编号</dt><dd>{record.usage?.taskId || '未取得'}</dd></div>
            {record.requestId && <div><dt>HTTP 请求编号</dt><dd>{record.requestId}</dd></div>}
            {record.workflowId && <div><dt>工作流 / 节点</dt><dd>{record.workflowId} / {record.nodeId || '整个工作流'}</dd></div>}
            {record.runId && <div><dt>运行编号</dt><dd>{record.runId}</dd></div>}
          </dl>
          {record.internalReason && <p>内部原因码：<code>{record.internalReason}</code></p>}
          {record.imageDelivery && <section className={styles.detailSection}>
            <h3>图片结果取回</h3>
            <p>{record.imageDelivery.state === 'legacy_hold' ? '原任务与账单保持原状态，等待管理员核对后操作。' : record.imageDelivery.state === 'refunded' ? '已结束取回并退款。' : record.imageDelivery.state === 'retrieving' ? '正在取回原任务结果，不会重新生成。' : '自动取回已停止，需管理员核对。'}</p>
            {record.imageDelivery.reason && <p>校验原因：<code>{record.imageDelivery.reason}</code> · 同内容完整下载失败 {record.imageDelivery.failures} 次</p>}
            {record.imageDelivery.sha256 && <p className={styles.digest}>SHA256：{record.imageDelivery.sha256}</p>}
            {refundConfirm && <p role="alert">确认结束原结果取回，并按原账单退回已扣费用？此操作不会重新生成。</p>}
            <div className={styles.actions}>
              {record.imageDelivery.canRetry && <button disabled={actionBusy || refundConfirm} onClick={onRetryDelivery}>重新取回</button>}
              {record.imageDelivery.canRefund && <button disabled={actionBusy} onClick={onRefundDelivery}>{refundConfirm ? '确认失败退款' : '失败退款'}</button>}
              {refundConfirm && <button disabled={actionBusy} onClick={onCancelRefund}>取消</button>}
            </div>
          </section>}
          <section className={styles.detailSection}><h3>费用与用量</h3>
            {record.executionMode === 'pool_browser' && <p className={styles.muted}>网站账号池按提交时的本站售价结算；以下为本站钱包记录，不代表网页账号费用。</p>}
            {record.executionMode === 'personal_browser' ? <p className={styles.muted}>使用个人账号网页额度，本站不扣模型费用；不记录或推算个人账号的费用回执。</p> : record.usage ? <dl className={styles.facts}>{receiptFields(record).map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl> : <p className={styles.muted}>没有费用回执。未记录不等于免费，请以钱包流水为准。</p>}
          </section>
          <section className={styles.detailSection}><h3>执行日志 <span>{record.events?.length ?? 0} 条</span></h3>
            {record.events?.length ? <ol className={styles.timeline}>{record.events.map((event, index) => <li key={`${event.time}-${index}`} data-level={event.level}><time>{usageTime(event.time)}</time><p>{event.message}</p></li>)}</ol> : <p className={styles.muted}>这条历史记录没有保存详细日志。</p>}
          </section>
        </>}
      </div>
    </dialog>
  )
}
