import { useDoubaoPool } from './logic/useDoubaoPool'
import styles from './styles/doubaoPool.module.css'

export default function DoubaoPoolPage() {
  const { setAccountEditorEl, ...ui } = useDoubaoPool()
  return <section className={styles.page} aria-label="网站豆包账号池">
    <header className={styles.header}><div><h2>网站豆包账号池</h2><p>统一分配网站视频任务。用户也可以继续使用自己的豆包账号。</p></div><button disabled={ui.busy} onClick={ui.reload}>重新加载</button></header>
    {ui.error && <p className={styles.error} role="alert">{ui.error}</p>}
    {ui.message && <p className={styles.message} role="status">{ui.message}</p>}
    {ui.loading && <p role="status">正在读取账号池…</p>}
    <div className={styles.summary}><span>已连接 <strong>{ui.data?.accounts.length ?? 0}</strong></span><span>排队中 <strong>{ui.data?.queued ?? 0}</strong></span><span>处理中 <strong>{ui.data?.active ?? 0}</strong></span><span>{ui.data?.enabled ? '网站池已开放' : '网站池未开放'}</span></div>
    <section className={styles.card}>
      <h3>开放与定价</h3><p className={styles.hint}>按次收费，提交时预占余额，成片保存后结算；失败或结束等待时释放余额。改价不影响已提交任务。</p>
      <fieldset disabled={ui.busy || ui.loading || !ui.data}>
        <label className={styles.check}><input type="checkbox" checked={ui.form.enabled} onChange={e => ui.changeSettings('enabled', e.target.checked)} />向网站用户开放账号池</label>
        <div className={styles.fields}>
          <label>Seedance 2.0 · 元 / 次<input inputMode="decimal" placeholder="未配置则不开放该型号" value={ui.form.standard} onChange={e => ui.changeSettings('standard', e.target.value)} /></label>
          <label>Seedance 2.0 Fast · 元 / 次<input inputMode="decimal" placeholder="未配置则不开放该型号" value={ui.form.fast} onChange={e => ui.changeSettings('fast', e.target.value)} /></label>
          <label>同时生成数<input type="number" min="1" max="16" value={ui.form.concurrency} onChange={e => ui.changeSettings('concurrency', e.target.value)} /></label>
        </div>
        <div className={styles.actions}><button className={styles.primary} onClick={ui.saveSettings}>保存设置</button></div>
      </fieldset>
    </section>
    <section className={styles.card}>
      <div className={styles.header}><div><h3>账号额度与调度</h3><p className={styles.hint}>设置可用型号、每日上限和优先级。优先级数字越小越先使用，达到每日上限后轮换。</p></div><a className={styles.linkButton} href="#/doubao-accounts">打开豆包账号管理</a></div>
      <p className={styles.hint}>每日上限按北京时间 00:00 更新，仅统计本站派发。实际网页额度可能不同，登录验证或权限异常的账号需管理员处理。</p>
      <div className={styles.accounts}>{ui.accounts.map(account => <article className={styles.account} key={account.id}>
        <div className={styles.header}><div><h4>{account.name}</h4><span className={styles.status}>{account.hosted ? '服务器托管' : '旧电脑连接'} · {account.status}</span></div><span className={styles.priority}>优先级 {account.priority}</span></div>
        <div className={styles.quota}><strong>{account.submitted} / {account.dailyLimit}</strong><span>今日已提交</span><small>准备中 {account.reserved} · 本站剩余 {account.remaining}</small></div>
        <p className={styles.hint}>{account.modelLabel}</p>{account.hosted && <p className={styles.sessionStatus} data-status={account.hostSession?.status}>{account.sessionLabel}<small>最近核验：{account.checkedLabel}</small></p>}<p className={styles.hint}>最近连接：{account.lastSeenLabel}</p>
        <p className={styles.hint}>{account.canvasCache.url ? '已缓存画布，下次核验后复用' : '首次任务自动查找或创建画布'}</p>
        {account.reason && <p className={styles.reason}>{account.reason}</p>}

        <div className={styles.actions}><button disabled={ui.busy || account.removalPending} onClick={() => ui.edit(account)}>设置账号</button>{account.blockedReason && <button disabled={ui.busy || account.removalPending} onClick={() => ui.resume(account.id)}>恢复调度</button>}<button title={account.deleteBlockedReason} disabled={ui.busy || Boolean(account.deleteBlockedReason)} onClick={() => ui.remove(account.id)}>{account.removalPending ? '重试删除' : '移除连接'}</button></div>
      </article>)}</div>
      {!ui.loading && !ui.accounts.length && <p className={styles.empty}>尚未连接网站账号。请先在“豆包账号管理”中导入或登录，再回来设置额度。</p>}
    </section>
    {ui.editing && <section className={styles.card} key={ui.editing.id} ref={setAccountEditorEl} tabIndex={-1} aria-label="设置账号"><h3>设置账号</h3><fieldset disabled={ui.busy}>
      <div className={styles.fields}><label>账号名称<input value={ui.editing.name} maxLength={40} onChange={e => ui.changeAccount('name', e.target.value)} /></label><label>本站每日上限<input type="number" min="1" max="100" value={ui.editing.dailyLimit} onChange={e => ui.changeAccount('dailyLimit', e.target.value)} /></label><label>优先级<input type="number" min="0" max="999" value={ui.editing.priority} onChange={e => ui.changeAccount('priority', e.target.value)} /></label></div>
      <div className={styles.checks}><label className={styles.check}><input type="checkbox" checked={ui.editing.enabled} onChange={e => ui.changeAccount('enabled', e.target.checked)} />启用该账号</label>{ui.models.map(model => <label className={styles.check} key={model.id}><input type="checkbox" checked={ui.editing?.models.includes(model.id) ?? false} onChange={e => ui.toggleModel(model.id, e.target.checked)} />{model.label}</label>)}</div>
      <div className={styles.actions}><button onClick={ui.closeEdit}>取消</button><button className={styles.primary} onClick={ui.saveAccount}>保存账号</button></div>
    </fieldset></section>}
  </section>
}
