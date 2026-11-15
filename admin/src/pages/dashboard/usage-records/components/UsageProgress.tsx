import type { UsageRecord } from '../../../../api/usageRecords'
import { useUsageProgress } from '../logic/format'
import styles from '../styles/usageRecords.module.css'

interface Props { record: UsageRecord; checkedAt: number; expanded?: boolean }

export default function UsageProgress({ record, checkedAt, expanded = false }: Props) {
  const view = useUsageProgress(record, checkedAt)
  return <div className={styles.progressBlock} data-paused={record.status === 'paused'}>
    <p>{view.label}</p>
    {view.percent !== undefined && <div className={styles.progressRow}><progress max={100} value={view.percent} aria-label="任务阶段进度" /><span>{view.percent}%</span></div>}
    {view.queue && <small>排队位置 {view.queue}</small>}
    {record.browser && <small>{view.connection} · {record.browser.submissionStarted ? '已记录提交意图' : '尚未提交生成'}</small>}
    {expanded && <>
      {view.percent !== undefined && <small>{view.estimated ? '与原页面同公式的时间估算，不代表真实渲染进度；成片保存后才完成' : record.executionMode === 'canvas_protocol_personal' ? '原页面显示进度，不代表服务端渲染比例' : '阶段进度，非视频渲染百分比'}</small>}
      <small>状态更新于 {view.updatedAt}</small>
      {record.browser && <dl className={styles.facts}>
        <div><dt>账号连接</dt><dd>{record.browser.connectionName || '原连接已移除'}</dd></div>
        <div><dt>画布记录</dt><dd>{record.browser.canvasSaved ? '已保存可复用画布' : '尚未保存画布'}</dd></div>
        <div><dt>参考图片</dt><dd>{record.browser.referenceCount} 张</dd></div>
        <div><dt>提交状态</dt><dd>{view.submitted}</dd></div>
      </dl>}
    </>}
  </div>
}
