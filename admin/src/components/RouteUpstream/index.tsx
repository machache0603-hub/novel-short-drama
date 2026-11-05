import type { RouteUpstream as RouteUpstreamData } from '../../api/routeUpstream'
import { useRouteUpstream } from './logic/useRouteUpstream'
import styles from './styles/routeUpstream.module.css'

interface Props { kind: RouteUpstreamData['kind']; model: string }

export default function RouteUpstream({ kind, model }: Props) {
  const ui = useRouteUpstream(kind, model)
  return <section className={styles.panel} aria-label="当前候选上游与价格">
    <header><div><h3>当前候选上游与价格</h3><p>分组型号：<code>{model}</code></p></div><button type="button" onClick={ui.refresh} disabled={ui.loading}>{ui.loading ? '正在获取…' : '获取上游名称与价格'}</button></header>
    <p className={styles.help}>这里显示本站当前路由候选。每次请求的实际服务商与费用请查看“使用记录”；上游参考价不会修改本站售价。</p>
    {ui.loading ? <p role="status" className={styles.empty}>正在获取上游名称与价格…</p> : ui.error ? <p role="alert" className={styles.error}>{ui.error}，可重新获取。</p> : ui.hasData && <>
      <p className={styles.meta}>{ui.groupName} · {ui.groupEnabled ? '分组已启用' : '分组已停用'} · {ui.fetchedAt}</p>
      {!ui.channels.length && <p className={styles.empty}>此分组暂无配置的上游通道。</p>}
      {ui.channels.map(channel => <article key={channel.providerId} className={styles.card} aria-label={`上游通道 ${channel.providerName}`}>
        <header><div><strong>{channel.providerName}</strong><span>优先级 {channel.priority}</span></div><span className={styles.status} data-available={channel.available}>{channel.stateLabel}</span></header>
        <dl className={styles.identity}><div><dt>配置型号</dt><dd>{channel.upstreamModel}</dd></div><div><dt>本次获取上游型号</dt><dd>{channel.identity.model}</dd></div><div><dt>本次获取上游名称</dt><dd>{channel.identity.name}</dd></div></dl>
        <div className={styles.prices}>
          <section aria-label="本站售价"><h4>本站售价</h4>{channel.siteRows.length ? channel.siteRows.map(row => <p key={row.label}><span>{row.label}</span><strong>{row.value || '未设置售价'}</strong></p>) : <p>未设置售价</p>}</section>
          <section aria-label="上游参考价"><h4>上游参考价</h4>{channel.upstreamRows.length ? channel.upstreamRows.map(row => <p key={row.label}><span>{row.label}</span><strong>{row.value || '无法获取上游价格'}</strong></p>) : <p>无法获取上游价格</p>}</section>
        </div>
        {channel.modeMismatch && <p className={styles.note}>上游计费单位与本站不同，不能直接比较。</p>}
        {channel.removed && <p className={styles.note}>该型号已不在上游当前目录中。</p>}
        {channel.currencyNote && <p className={styles.note}>{channel.currencyNote}</p>}
        {channel.note && <p className={styles.note}>{channel.note}</p>}
        <footer><span>来源：{channel.sourceUrl ? <a href={channel.sourceUrl} target="_blank" rel="noreferrer">{channel.sourceLabel}</a> : channel.sourceLabel}</span><span>{channel.updatedAt}</span>{channel.groupLabel && <span>{channel.groupLabel}</span>}</footer>
      </article>)}
    </>}
  </section>
}
