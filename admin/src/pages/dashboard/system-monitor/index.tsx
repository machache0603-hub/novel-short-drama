import DataTable from '../../../components/DataTable'
import EmptyState from '../../../components/EmptyState'
import ErrorBanner from '../../../components/ErrorBanner'
import Icon from '../../../components/Icon'
import PageHeader from '../../../components/PageHeader'
import SectionCard from '../../../components/SectionCard'
import StatusPill from '../../../components/StatusPill'
import ui from '../../../styles/ui.module.css'
import { useSystemMonitor } from './logic/useSystemMonitor'
import styles from './styles/systemMonitor.module.css'

export default function SystemMonitorPage() {
  const monitor = useSystemMonitor()
  return (
    <section className={styles.page} aria-label="系统监控">
      <PageHeader
        eyebrow="系统"
        title="系统监控"
        description="查看服务器资源占用与后端运行状态。切换页面或隐藏浏览器标签时暂停自动采集。"
        actions={<>
          <label className={ui.check}><input type="checkbox" checked={monitor.automatic} onChange={monitor.toggleAutomatic} />每 5 秒刷新</label>
          <button type="button" className={`${ui.btn} ${ui.primary}`} onClick={monitor.refresh} disabled={monitor.busy}><Icon name="refresh" size={15} />{monitor.busy ? '采集中…' : '立即刷新'}</button>
        </>}
        meta={<>
          <StatusPill tone={monitor.statusTone}>{monitor.statusText}</StatusPill>
          <span className={styles.meta}>{monitor.host}</span>
          <span className={styles.meta}>最后采集：{monitor.updatedAt}</span>
        </>}
      />
      {monitor.error && <ErrorBanner message={`${monitor.error}。${monitor.hasData ? '当前保留上次成功采集的数据。' : '请点击“立即刷新”重试。'}`} onRetry={monitor.refresh} retrying={monitor.busy} />}
      {monitor.warnings.length > 0 && <div className={ui.warning} role="status">{monitor.warnings.map(message => <p key={message} className={styles.warningLine}>{message}</p>)}</div>}
      {!monitor.hasData && monitor.busy && <EmptyState kind="loading" title="正在采集服务器指标…" compact />}
      <div className={styles.cards}>
        {monitor.cards.map(card => (
          <article className={styles.card} key={card.title} data-tone={card.tone}>
            <h2>{card.title}</h2><strong>{card.value}</strong><p>{card.detail}</p>
            {card.progress != null && <progress max={100} value={card.progress} aria-label={`${card.title}占用比例`} />}
          </article>
        ))}
      </div>
      <div className={styles.grid}>
        <SectionCard title="系统负载与内存" description="负载表示正在运行或等待资源的任务数量，可结合 CPU 核心数判断压力。">
          <div className={styles.loads}>{monitor.loads.map(load => <div key={load.label}><strong>{load.value}</strong><span>{load.label}平均负载</span></div>)}</div>
          <dl className={styles.list}>{monitor.memory.map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>
        </SectionCard>
        <SectionCard title="后端进程" description="当前应用进程的资源占用，与整台服务器的内存用量分别统计。">
          <dl className={styles.list}>{monitor.process.map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>
        </SectionCard>
      </div>
      <SectionCard title="本地磁盘" footer={<span>内存按总量减去可用量计算，包含可回收缓存的可用容量；磁盘剩余为应用可用空间，系统预留空间不计入其中。</span>} flush>
        <DataTable label="本地磁盘（可横向滚动）" fit state={monitor.disks.length === 0 && <EmptyState kind={monitor.hasData ? 'empty' : 'loading'} title={monitor.hasData ? '暂无可用磁盘指标' : '等待磁盘数据'} compact />}>
          <table className={styles.table}><thead><tr><th>挂载位置</th><th>文件系统</th><th>总容量</th><th>已使用</th><th>剩余可用</th><th>使用率</th></tr></thead>
            <tbody>{monitor.disks.map(disk => <tr key={disk.mount}><td>{disk.mount}</td><td>{disk.filesystem}</td><td>{disk.totalText}</td><td>{disk.usedText}</td><td className={styles.available}>{disk.availableText}</td><td data-tone={disk.tone}><span>{disk.percentText}</span><progress max={100} value={disk.usedPercent} aria-label={`${disk.mount} 磁盘使用率`} /></td></tr>)}</tbody>
          </table>
        </DataTable>
      </SectionCard>
      <p className={styles.footer}>指标来自后端所在操作系统；容器部署时以容器可见资源为准。</p>
    </section>
  )
}
