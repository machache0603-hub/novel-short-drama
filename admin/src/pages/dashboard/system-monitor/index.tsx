import { useSystemMonitor } from './logic/useSystemMonitor'
import styles from './styles/systemMonitor.module.css'

export default function SystemMonitorPage() {
  const monitor = useSystemMonitor()
  return (
    <section className={styles.page} aria-label="系统监控">
      <header className={styles.head}>
        <div><small>SYSTEM MONITOR</small><h1>系统监控</h1><p>查看服务器资源占用与后端运行状态</p></div>
        <div className={styles.actions}>
          <label><input type="checkbox" checked={monitor.automatic} onChange={monitor.toggleAutomatic} />每 5 秒刷新</label>
          <button onClick={monitor.refresh} disabled={monitor.busy}>{monitor.busy ? '采集中…' : '立即刷新'}</button>
        </div>
      </header>
      <div className={styles.status}>
        <span data-tone={monitor.error || monitor.warnings.length ? 'warning' : 'normal'}>{monitor.error ? '刷新失败' : monitor.hasData ? monitor.warnings.length ? '部分指标不可用' : '监控正常' : '等待采集'}</span>
        <span>{monitor.host}</span><span>最后采集：{monitor.updatedAt}</span>
      </div>
      {monitor.error && <div className={styles.error} role="alert">{monitor.error}。{monitor.hasData ? '当前保留上次成功采集的数据。' : '请点击“立即刷新”重试。'}</div>}
      {monitor.warnings.length > 0 && <div className={styles.notice} role="status">{monitor.warnings.map(message => <p key={message}>{message}</p>)}</div>}
      {!monitor.hasData && monitor.busy && <p className={styles.loading} role="status">正在采集服务器指标…</p>}
      <div className={styles.cards}>
        {monitor.cards.map(card => (
          <article className={styles.card} key={card.title} data-tone={card.tone}>
            <h2>{card.title}</h2><strong>{card.value}</strong><p>{card.detail}</p>
            {card.progress != null && <progress max={100} value={card.progress} aria-label={`${card.title}占用比例`} />}
          </article>
        ))}
      </div>
      <div className={styles.grid}>
        <section className={styles.panel}>
          <h2>系统负载与内存</h2>
          <div className={styles.loads}>{monitor.loads.map(load => <div key={load.label}><strong>{load.value}</strong><span>{load.label}平均负载</span></div>)}</div>
          <p className={styles.note}>负载表示正在运行或等待资源的任务数量，可结合 CPU 核心数判断压力。</p>
          <dl>{monitor.memory.map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>
        </section>
        <section className={styles.panel}>
          <h2>后端进程</h2><p className={styles.note}>当前应用进程的资源占用，与整台服务器的内存用量分别统计。</p>
          <dl>{monitor.process.map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>
        </section>
      </div>
      <section className={styles.panel}>
        <h2>本地磁盘</h2>
        <div className={styles.tableWrap}>
          <table><thead><tr><th>挂载位置</th><th>文件系统</th><th>总容量</th><th>已使用</th><th>剩余可用</th><th>使用率</th></tr></thead>
            <tbody>{monitor.disks.map(disk => <tr key={disk.mount}><td>{disk.mount}</td><td>{disk.filesystem}</td><td>{disk.totalText}</td><td>{disk.usedText}</td><td className={styles.available}>{disk.availableText}</td><td data-tone={disk.tone}><span>{disk.percentText}</span><progress max={100} value={disk.usedPercent} aria-label={`${disk.mount} 磁盘使用率`} /></td></tr>)}</tbody>
          </table>
        </div>
        {monitor.disks.length === 0 && <p className={styles.loading}>{monitor.hasData ? '暂无可用磁盘指标' : '等待磁盘数据'}</p>}
        <p className={styles.note}>内存按总量减去可用量计算，包含可回收缓存的可用容量；磁盘剩余为应用可用空间，系统预留空间不计入其中。</p>
      </section>
      <p className={styles.footer}>指标来自后端所在操作系统；容器部署时以容器可见资源为准。切换页面或隐藏浏览器标签时暂停自动采集。</p>
    </section>
  )
}
