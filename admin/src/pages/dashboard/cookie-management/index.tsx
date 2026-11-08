import CookieEditor from './components/CookieEditor'
import HostedRemote from './components/HostedRemote'
import { useCookieManagement } from './logic/useCookieManagement'
import styles from './styles/cookieManagement.module.css'

export default function CookieManagementPage() {
  const { accounts, loading, error, refresh, host, cookies, setEditorEl, validCount } = useCookieManagement()
  return <section className={styles.page} aria-label="Cookie 管理">
    <header className={styles.header}><div><h1>Cookie 管理</h1><p>导入并管理网站豆包账号的登录凭证，服务器自动检查登录状态。</p></div><div className={styles.addActions}><a className={styles.linkButton} href="#/account-settings/doubao-pool">账号池设置</a><button disabled={loading} onClick={refresh}>重新加载</button></div></header>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {loading && <p role="status">正在读取服务器账号…</p>}
    <div className={styles.summary}><span>服务器账号 <strong>{accounts.length}</strong></span><span>登录可用 <strong>{validCount}</strong></span><span>新导入账号检查通过后，在账号池设置中启用</span></div>
    <section className={styles.card}>
      <div className={styles.header}><div><h2>导入与检查</h2><p className={styles.hint}>支持粘贴 Cookie 或选择导出文件，每批最多 20 个账号。</p></div><div className={styles.addActions}><button className={styles.primary} disabled={cookies.busy || !host.status?.ready} onClick={() => cookies.begin('single')}>导入 Cookie</button><button disabled={cookies.busy || !host.status?.ready} onClick={() => cookies.begin('batch')}>批量导入</button><button disabled={cookies.busy || !host.status?.ready || !accounts.length} onClick={() => cookies.check(accounts)}>检查全部账号</button><button disabled={host.busy || !host.status?.ready} onClick={host.beginAdd}>远程登录添加</button></div></div>
      <p className={styles.hint} role="status">{host.serviceLabel}</p>
      {host.error && <p className={styles.error} role="alert">{host.error}</p>}
      {cookies.error && <p className={styles.error} role="alert">{cookies.error}</p>}
      {cookies.message && <p className={styles.message} role="status">{cookies.message}</p>}
      {host.adding && <section className={styles.pairing} aria-label="添加云端账号"><label>云端账号名称<input value={host.name} maxLength={40} disabled={host.busy} onChange={e => host.changeName(e.target.value)} /></label><p className={styles.hint}>创建后在远程窗口登录豆包，关闭窗口会自动检查。检查通过后到账号池设置中配置型号、额度并启用。</p><div className={styles.addActions}><button disabled={host.busy} onClick={host.cancelAdd}>取消添加</button><button disabled={host.busy || !host.name.trim()} className={styles.primary} onClick={host.create}>{host.busy ? '正在准备浏览器…' : '创建并登录'}</button></div></section>}
      <CookieEditor ui={cookies} setEditorEl={setEditorEl} />
      {cookies.results.length > 0 && <div className={styles.importResults} aria-label="导入结果">{cookies.results.map((r, i) => <p key={i} className={r.error ? styles.error : styles.message}>{r.name}：{r.error || '已保存，等待检查'}</p>)}</div>}
      <details className={styles.help}><summary>导入格式与状态说明</summary><p>单账号：粘贴 Cookie-Editor 导出的 JSON、Cookie 文本，或选择一个文件。批量：多选导出文件，或粘贴由 name 和 cookies 组成的账号数组。文件名用作账号名称，可在账号池设置中修改。</p><p>登录可用表示服务器已确认登录；登录失效需更新 Cookie，网页验证需打开远程窗口处理。网络异常和未识别状态不等于 Cookie 过期，系统会在空闲时重查。检查不会生成视频，也不代表账号有剩余额度或特定型号权限。</p><p>网站号池只使用服务器账号。个人电脑账号仍在用户端独立连接。</p></details>
    </section>
    <section className={styles.card} aria-label="服务器账号列表">
      <h2>服务器账号</h2><p className={styles.hint}>Cookie 仅在点击编辑时读取。每日额度、收费和启停调度在“账号池设置”中管理。</p>
      <div className={styles.accounts}>{accounts.map(account => <article className={styles.account} key={account.id}>
        <div className={styles.header}><div><h3>{account.name}</h3><span className={styles.status}>{account.hostSession?.source === 'cookie' ? 'Cookie 导入' : '远程登录'} · {account.enabled ? '已启用' : '已停用'}</span></div></div>
        <p className={styles.sessionStatus} data-status={account.hostSession?.status}>{account.sessionLabel}<small>最近核验：{account.checkedLabel}</small></p>
        <p className={styles.hint}>{host.accountStates[account.id]}</p>
        <div className={styles.actions}><button disabled={cookies.busy || !host.status?.ready || !account.hostProvisioned} onClick={() => cookies.edit(account)}>编辑 Cookie</button><button disabled={cookies.busy || !host.status?.ready || !account.hostProvisioned} onClick={() => cookies.check([account])}>检查状态</button><button disabled={host.busy || !host.status?.ready || !account.hostProvisioned} onClick={() => host.open(account.id, account.name)}>登录 / 检查账号</button>{!account.hostProvisioned && <button disabled={host.busy || !host.status?.ready} onClick={() => host.action(account.id, 'initialize')}>重新初始化</button>}<button disabled={host.busy || !host.status?.ready} onClick={() => host.action(account.id, 'stop')}>停止云端浏览器</button></div>
      </article>)}</div>
      {!loading && !accounts.length && <p className={styles.empty}>尚未添加服务器账号。可在上方导入 Cookie，或通过远程窗口登录。</p>}
    </section>
    {host.remote && <HostedRemote id={host.remote.id} name={host.remote.name} sessionId={host.remote.sessionId} onClose={host.closeRemote} />}
  </section>
}
