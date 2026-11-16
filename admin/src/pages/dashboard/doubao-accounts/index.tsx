import DeleteAccountDialog from './components/DeleteAccountDialog'
import CookieEditor from './components/CookieEditor'
import HostedRemote from './components/HostedRemote'
import AccountFilters from './components/AccountFilters'
import AccountTable from './components/AccountTable'
import AccountPagination from './components/AccountPagination'
import PoolConfigurationDialog from './components/PoolConfigurationDialog'
import { useDoubaoAccounts } from './logic/useDoubaoAccounts'
import PageHeader from '../../../components/PageHeader'
import { usePermissions } from '../../../hooks/usePermissions'
import styles from './styles/doubaoAccounts.module.css'

export default function DoubaoAccountsPage() {
  const { accounts, list, loading, refreshing, error, reload, host, cookies, setEditorEl, setTableEl, validCount, enabledCount, showHelp, toggleHelp, deletion, setDialogEl, statisticsNote, configuration, setConfigurationDialogEl, poolEnabled } = useDoubaoAccounts()
  const busy = configuration.busy || cookies.busy || host.busy || deletion.busy
  const { can } = usePermissions()
  const configurationError = !configuration.form && configuration.error
  const configurationMessage = !configuration.form && configuration.message
  return <section className={styles.page} aria-label="豆包账号池">
    <PageHeader
      eyebrow="豆包渠道"
      title="豆包账号池"
      description="统一管理网站豆包号池（DB1）的服务器账号、启停、型号、额度及收费设置。"
      actions={<div className={styles.addActions}><button disabled={!configuration.ready || busy || !can('doubao.pool')} onClick={configuration.openPool}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h8M15 6h2M3 14h8" /><circle cx="13" cy="6" r="2" /><circle cx="7" cy="14" r="2" /></svg>账号池设置</button><button disabled={loading || refreshing || busy} onClick={reload}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M16.8 7A7 7 0 1 0 17 12M17 3v4h-4" /></svg>{refreshing ? '正在刷新…' : '刷新'}</button></div>}
    />
    <div className={styles.summary}>
      <span className={styles.service} data-ready={Boolean(host.status?.ready)} title={host.serviceLabel} role="status">{host.status?.ready ? '云端浏览器服务已就绪' : host.serviceLabel}</span>
      <div className={styles.counts}><span>{poolEnabled ? '网站号池已开放' : '网站号池未开放'}</span><span>服务器账号：<strong>{accounts.length}</strong></span><span>登录可用：<strong>{validCount}</strong></span><span>已启用：<strong>{enabledCount}</strong></span></div>
    </div>
    {(error || host.error || cookies.error || cookies.message || deletion.message || statisticsNote || configurationError || configurationMessage) && <div className={styles.feedback}>
      {configurationError && <p className={styles.error} role="alert">{configurationError}</p>}
      {configurationMessage && <p className={styles.message} role="status">{configurationMessage}</p>}
      {deletion.message && <p className={styles.message} role="status">{deletion.message}</p>}
      {statisticsNote && <p className={styles.hint} role="status">{statisticsNote}</p>}
      {error && <p className={styles.error} role="alert">{error}；已显示的账号信息可能不是最新状态。</p>}
      {host.error && <p className={styles.error} role="alert">{host.error}</p>}
      {cookies.error && <p className={styles.error} role="alert">{cookies.error}</p>}
      {cookies.message && <p className={styles.message} role="status">{cookies.message}</p>}
    </div>}
    <section className={styles.card} aria-label="网站号池账号管理">
      <div className={styles.controls} role="region" aria-label="账号操作与筛选">
        <div className={styles.toolbar}>
          <div className={styles.addActions}>
            <button className={styles.primary} disabled={busy || !host.status?.ready || !can('doubao.import')} onClick={() => cookies.begin('single')}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M10 13V2m-4 4 4-4 4 4M3 12v5h14v-5" /></svg>导入 Cookie</button>
            <button disabled={busy || !host.status?.ready || !can('doubao.import')} onClick={() => cookies.begin('batch')}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M7 3h7l3 3v9H7zM14 3v3h3M4 6v11h9" /></svg>批量导入</button>
            <button disabled={busy || !host.status?.ready || !can('doubao.remote')} onClick={host.beginAdd}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="2.5" y="3.5" width="15" height="10" rx="1.5" /><path d="M7 17h6M10 13.5V17" /></svg>远程登录添加</button>
            <button disabled={loading || busy || !host.status?.ready || !accounts.length || !can('doubao.check')} onClick={() => cookies.check(accounts)}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><circle cx="10" cy="10" r="7" /><path d="m7 10 2 2 4-4" /></svg>检查全部账号</button>
          </div>
          <button className={styles.textButton} aria-expanded={showHelp} aria-controls="doubao-import-help" onClick={toggleHelp}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><circle cx="10" cy="10" r="7" /><path d="M8 8a2 2 0 1 1 2.8 1.8c-.5.3-.8.7-.8 1.2v.4M10 14h.01" /></svg>导入说明</button>
        </div>
        {showHelp && <div id="doubao-import-help" className={styles.help}><p>单账号支持 Cookie-Editor / Playwright JSON、Cookie 文本或单个导出文件；批量支持多选文件或由 name 和 cookies 组成的账号数组，每批最多 20 个账号。文件名用作账号名称，可在该行「设置账号」中修改。</p><p>新账号默认停用，检查通过后用该行启停开关启用，也可在「设置账号」中配置型号、额度和优先级。登录失效需更新 Cookie，网页验证需打开远程窗口处理；网络异常和未识别状态会在空闲时重查。检查不生成视频，也不代表账号有剩余额度或特定型号权限。“检查全部账号”覆盖全部服务器账号，不受筛选和分页影响。</p><p>网站号池只使用服务器账号，个人电脑账号继续在用户端独立连接。{host.serviceLabel}。</p></div>}
        {host.adding && <section className={styles.pairing} aria-label="添加云端账号"><h3>远程登录添加</h3><label>云端账号名称<input value={host.name} maxLength={40} disabled={host.busy} onChange={e => host.changeName(e.target.value)} /></label><p className={styles.hint}>创建后在远程窗口登录豆包，关闭窗口会自动检查。检查通过后在该行「设置账号」中配置型号、额度并启用。</p><div className={styles.addActions}><button disabled={host.busy} onClick={host.cancelAdd}>取消添加</button><button disabled={host.busy || !host.name.trim()} className={styles.primary} onClick={host.create}>{host.busy ? '正在准备浏览器…' : '创建并登录'}</button></div></section>}
        <CookieEditor ui={cookies} setEditorEl={setEditorEl} />
        {cookies.results.length > 0 && <div className={styles.importResults} aria-label="导入结果">{cookies.results.map((r, i) => <p key={i} className={r.error ? styles.error : styles.message}>{r.name}：{r.error || '已保存，等待检查'}</p>)}</div>}
        <AccountFilters list={list} />
      </div>
      <p className={styles.srOnly} aria-live="polite">{loading ? '正在读取账号…' : list.hasFilters ? `已筛选 ${list.total} / ${accounts.length} 个账号` : `${accounts.length} 个服务器账号，按账号名称排序`}</p>
      <AccountTable list={list} host={host} cookies={cookies} loading={loading} error={error} setTableEl={setTableEl} deletion={deletion} configuration={configuration} />
      <AccountPagination list={list} />
      <p className={styles.footnote}>行内开关控制启停，「设置账号」调整型号和优先级，右上角「账号池设置」管理收费和并发。额度以豆包实际报错为准，用完后当日不再提交新请求，北京时间次日 00:00 允许重新尝试；已提交数仅作统计，不推算剩余额度。近 30 天含今日，仅统计本站成功保存的视频；Cookie 到期仅供参考。</p>
    </section>
    {deletion.target && <DeleteAccountDialog {...deletion} setDialogEl={setDialogEl} />}
    {configuration.form && <PoolConfigurationDialog ui={configuration} setDialogEl={setConfigurationDialogEl} />}
    {host.remote && <HostedRemote id={host.remote.id} name={host.remote.name} sessionId={host.remote.sessionId} onClose={host.closeRemote} />}
  </section>
}
