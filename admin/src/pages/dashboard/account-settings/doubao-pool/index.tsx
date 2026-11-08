import { useDoubaoPool } from './logic/useDoubaoPool'
import { useHostedPool } from './logic/useHostedPool'
import HostedRemote from './components/HostedRemote'
import styles from './styles/doubaoPool.module.css'

export default function DoubaoPoolPage() {
  const { setAccountEditorEl, ...ui } = useDoubaoPool()
  const host = useHostedPool(ui.refresh)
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
      <div className={styles.header}><div><h3>账号连接</h3><p className={styles.hint}>支持服务器托管和电脑扩展两种方式。优先级数字越小越先使用，达到每日上限后切换其他可用账号。</p></div><div className={styles.addActions}><button className={styles.primary} disabled={host.busy || !host.status?.ready} onClick={host.beginAdd}>添加云端账号</button><button disabled={ui.busy || ui.loading} onClick={ui.pair}>添加电脑账号</button></div></div>
      <p className={styles.hint} role="status">{host.serviceLabel}</p>
      {host.error && <p className={styles.error} role="alert">{host.error}</p>}
      {host.adding && <section className={styles.pairing} aria-label="添加云端账号"><label>云端账号名称<input value={host.name} maxLength={40} disabled={host.busy} onChange={e => host.changeName(e.target.value)} /></label><p className={styles.hint}>创建后在远程窗口登录豆包，关闭窗口后设置每日上限、可用型号并启用。你的电脑可以关闭。</p><div className={styles.addActions}><button disabled={host.busy} onClick={host.cancelAdd}>取消添加</button><button disabled={host.busy || !host.name.trim()} className={styles.primary} onClick={host.create}>{host.busy ? '正在准备浏览器…' : '创建并登录'}</button></div></section>}
      <details className={styles.help}><summary>两种接入方式</summary><p>服务器托管：点击“添加云端账号”，在后台远程窗口完成登录；无需在个人电脑安装扩展。登录状态保留在服务器独立浏览器中，出现验证时在此打开原账号处理。</p><ol><li>电脑扩展：在独立 Chrome / Edge 用户配置文件中登录一个豆包账号。</li><li><a href="/extensions/doubao-browser.zip?v=0.1.20" download>下载浏览器扩展</a>，在扩展管理页加载解压后的目录。</li><li>点击“添加电脑账号”，将连接信息粘贴到扩展，并保持该电脑和浏览器在线。</li></ol><p>两种方式均需设置每日上限、可用型号并启用。网站池任务会发送到实际执行的豆包账号；个人账号连接继续独立使用。</p></details>
      {ui.pairing && <div className={styles.pairing}><label htmlFor="pool-connection">账号池连接信息 · 5 分钟有效<textarea id="pool-connection" readOnly rows={3} value={ui.connection} /></label><button onClick={ui.copyPairing}>复制连接信息</button></div>}
      <p className={styles.hint}>每日上限按北京时间 00:00 更新，仅统计本站派发。实际网页额度可能不同，登录验证或权限异常的账号需管理员处理。</p>
      <div className={styles.accounts}>{ui.accounts.map(account => <article className={styles.account} key={account.id}>
        <div className={styles.header}><div><h4>{account.name}</h4><span className={styles.status}>{account.hosted ? '服务器托管' : '电脑扩展'} · {account.status}</span></div><span className={styles.priority}>优先级 {account.priority}</span></div>
        <div className={styles.quota}><strong>{account.submitted} / {account.dailyLimit}</strong><span>今日已提交</span><small>准备中 {account.reserved} · 本站剩余 {account.remaining}</small></div>
        <p className={styles.hint}>{account.modelLabel}</p><p className={styles.hint}>最近连接：{account.lastSeenLabel}</p>
        <p className={styles.hint}>{account.canvasCache.url ? '已缓存画布，下次核验后复用' : '首次任务自动查找或创建画布'}</p>
        {account.reason && <p className={styles.reason}>{account.reason}</p>}
        {account.hosted && <><p className={styles.hint}>{host.accountStates[account.id]}</p><div className={styles.actions}><button disabled={host.busy || !host.status?.ready || !account.hostProvisioned} onClick={() => host.open(account.id, account.name)}>登录 / 检查账号</button>{!account.hostProvisioned && <button disabled={host.busy || !host.status?.ready} onClick={() => host.action(account.id, 'initialize')}>重新初始化</button>}<button disabled={host.busy || !host.status?.ready} onClick={() => host.action(account.id, 'stop')}>停止云端浏览器</button></div></>}
        <div className={styles.actions}><button disabled={ui.busy} onClick={() => ui.edit(account)}>设置账号</button>{account.blockedReason && <button disabled={ui.busy} onClick={() => ui.resume(account.id)}>恢复调度</button>}<button disabled={ui.busy} onClick={() => ui.remove(account.id)}>移除连接</button></div>
      </article>)}</div>
      {!ui.loading && !ui.accounts.length && <p className={styles.empty}>尚未连接网站账号。添加账号后，在此设置每日上限和可用型号。</p>}
    </section>
    {ui.editing && <section className={styles.card} key={ui.editing.id} ref={setAccountEditorEl} tabIndex={-1} aria-label="设置账号"><h3>设置账号</h3><fieldset disabled={ui.busy}>
      <div className={styles.fields}><label>账号名称<input value={ui.editing.name} maxLength={40} onChange={e => ui.changeAccount('name', e.target.value)} /></label><label>本站每日上限<input type="number" min="1" max="100" value={ui.editing.dailyLimit} onChange={e => ui.changeAccount('dailyLimit', e.target.value)} /></label><label>优先级<input type="number" min="0" max="999" value={ui.editing.priority} onChange={e => ui.changeAccount('priority', e.target.value)} /></label></div>
      <div className={styles.checks}><label className={styles.check}><input type="checkbox" checked={ui.editing.enabled} onChange={e => ui.changeAccount('enabled', e.target.checked)} />启用该账号</label>{ui.models.map(model => <label className={styles.check} key={model.id}><input type="checkbox" checked={ui.editing?.models.includes(model.id) ?? false} onChange={e => ui.toggleModel(model.id, e.target.checked)} />{model.label}</label>)}</div>
      <div className={styles.actions}><button onClick={ui.closeEdit}>取消</button><button className={styles.primary} onClick={ui.saveAccount}>保存账号</button></div>
    </fieldset></section>}
    {host.remote && <HostedRemote id={host.remote.id} name={host.remote.name} sessionId={host.remote.sessionId} onClose={host.closeRemote} />}
  </section>
}
