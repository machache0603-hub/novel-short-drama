import type { UsageRecord } from '../../../../api/usageRecords'
import Icon from '../../../../components/Icon'
import ui from '../../../../styles/ui.module.css'
import { usageHistoryLabel } from '../logic/canvasUsage'
import { money, usageCost, usageDuration, usageKindLabel, usageModelLabel, usageStatusLabel, usageTime } from '../logic/format'
import { channelLabel, mediaSeconds, recordedPayment, recordedUnitPrice, usageQuantity } from '../logic/report'
import styles from '../styles/usageRecords.module.css'
import UsageProgress from './UsageProgress'

interface Props {
  category: string
  records: UsageRecord[]
  checkedAt: number
  onOpen: (id: string) => void
}

export default function UsageTable({ category, records, checkedAt, onOpen }: Props) {
  return <table className={styles.table}>
    <thead><tr>
      <th scope="col">提交时间 / 用户</th>
      <th scope="col">{category === 'system' ? '操作 / 画布' : '请求 / 模型'}</th>
      <th scope="col">执行状态</th>
      {category === 'text' && <><th scope="col" data-align="end">输入（含缓存）</th><th scope="col" data-align="end">输出</th><th scope="col" data-align="end">缓存读取</th><th scope="col" data-align="end">缓存写入</th></>}
      {category === 'image' && <><th scope="col">规格 / 张数</th><th scope="col">单价</th></>}
      {category === 'video' && <><th scope="col">执行渠道</th><th scope="col">规格 / 成片时长</th><th scope="col">计费时长</th><th scope="col">单价</th></>}
      {category !== 'system' && <th scope="col">本站净扣费 / 结算</th>}
      {category === 'all' && <th scope="col">总耗时</th>}
      <th scope="col" data-sticky="end"><span className={ui.srOnly}>操作</span></th>
    </tr></thead>
    <tbody>{records.map(record => <UsageRow key={record.id} category={category} record={record} checkedAt={checkedAt} onOpen={onOpen} />)}</tbody>
  </table>
}

interface RowProps {
  category: string
  record: UsageRecord
  checkedAt: number
  onOpen: (id: string) => void
}

function UsageRow({ category, record, checkedAt, onOpen }: RowProps) {
  const report = record.report
  const payment = recordedPayment(record)
  return <tr>
    <td><time dateTime={record.createdAt}>{usageTime(record.createdAt)}</time><small>{record.userName || '未命名用户'} · #{record.userId}</small></td>
    <td className={styles.modelCell}>
      <strong title={record.title}>{record.title}</strong>
      {category === 'system' ? <small title={record.workflowId}>{usageKindLabel(record)}{record.workflowId && ` · ${record.workflowId}`}</small>
        : <small title={usageModelLabel(record)}>{usageKindLabel(record)} · {usageModelLabel(record)}</small>}
      {record.historical && <span className={styles.history}>{usageHistoryLabel(record)}</span>}
    </td>
    <td><span className={styles.status} data-status={record.status}>{usageStatusLabel(record)}</span>{record.progress ? <UsageProgress record={record} checkedAt={checkedAt} /> : record.error && <small className={styles.reason} title={record.error}>{record.error}</small>}</td>
    {category === 'text' && <>
      <td className={styles.amount} data-align="end">{usageQuantity(report?.inputTokens)}</td>
      <td className={styles.amount} data-align="end">{usageQuantity(report?.outputTokens)}</td>
      <td className={styles.amount} data-align="end">{usageQuantity(report?.cacheReadTokens)}</td>
      <td className={styles.amount} data-align="end">{usageQuantity(report?.cacheWriteTokens)}</td>
    </>}
    {category === 'image' && <><td>{record.usage?.resolution || '—'}{report?.images !== undefined && <small>{usageQuantity(report.images)} 张</small>}</td><td>{recordedUnitPrice(record)}</td></>}
    {category === 'video' && <>
      <td>{channelLabel(report?.channel)}{record.provider && <small className={styles.provider} title={record.provider}>{record.provider}</small>}</td>
      <td>{record.usage?.resolution || '—'} · {mediaSeconds(report?.outputMs)}{report?.requestedMs !== undefined && <small>请求 {mediaSeconds(report.requestedMs)}</small>}</td>
      <td>{mediaSeconds(report?.billedMs)}</td><td>{recordedUnitPrice(record)}</td>
    </>}
    {category !== 'system' && <td className={styles.amount}>
      <span className={styles.costText}>{payment ? payment.amount || payment.label : usageCost(record)}</span>
      {payment?.amount && <small>{payment.label}</small>}
      {payment?.reservation && <small>预留报价 {payment.reservation}</small>}
      {payment?.refund ? <small>已退 {payment.refund}</small> : !payment && record.usage?.refundedCost && <small>已退 {money(record.usage.refundedCost)}</small>}
    </td>}
    {category === 'all' && <td>{usageDuration(record)}</td>}
    <td data-sticky="end"><button type="button" className={`${ui.btn} ${ui.sm}`} aria-label={`查看 ${record.title} 的日志`} onClick={() => onOpen(record.id)}>查看日志 <Icon name="external" size={13} /></button></td>
  </tr>
}
