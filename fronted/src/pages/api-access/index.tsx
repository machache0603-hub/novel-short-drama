import ApiIntegrationGuide from './components/ApiIntegrationGuide'
import ApiKeyDialogs from './components/ApiKeyDialogs'
import { useApiAccess } from './logic/useApiAccess'
import styles from './styles/apiAccess.module.css'

export default function ApiAccessPage() {
  const ui = useApiAccess()
  return <div className={styles.page}><div className={styles.content}>
    <header className={styles.header}>
      <div className={styles.identity}><span className={styles.icon} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="m8 6-5 6 5 6m8-12 5 6-5 6M14 3l-4 18" /></svg></span><div><h1>开放 API</h1><p>让你的应用接入 Seedance 视频生成</p></div></div>
      <div className={styles.actions}><a href="#/docs?topic=public-api">接入文档 ↗</a><button type="button" onClick={ui.refresh} disabled={ui.loading || ui.busy || ui.readOnly}>{ui.loading ? '读取中…' : '刷新'}</button></div>
    </header>
    <section className={styles.connection}>
      <div><span className={styles.eyebrow}>API BASE URL</span><code>{ui.endpoint}</code><p>使用本站公开模型 ID 和统一素材字段，将请求交给本站处理。</p></div>
      <button type="button" onClick={() => ui.copyExample('endpoint', ui.endpoint)}>{ui.copiedExample === 'endpoint' ? '已复制地址' : '复制接口地址'}</button>
    </section>
    {ui.readOnly && <p className={styles.note}>当前为管理员查看模式，请在你自己的账号中打开此页面管理 API 密钥。</p>}
    {ui.error && <p className={styles.error} role="alert">{ui.error}</p>}
    {ui.notice && <p className={styles.success} role="status">{ui.notice}</p>}
    <section className={styles.panel} aria-labelledby="api-keys-title">
      <header className={styles.sectionHeader}><div><h2 id="api-keys-title">我的 API 密钥 <span>{ui.activeCount} / {ui.maxKeys}</span></h2><p>只管理当前账号的密钥，每个项目可独立创建和撤销。</p></div><button type="button" className={styles.primary} onClick={ui.openCreate} disabled={!ui.canCreate}>创建密钥</button></header>
      {ui.activeCount >= ui.maxKeys && <p className={styles.limit}>已达到 {ui.maxKeys} 个有效密钥上限，请先撤销不再使用的密钥。</p>}
      {ui.loading && !ui.keys.length ? <p className={styles.empty}>正在读取密钥…</p> : !ui.keys.length ? <p className={styles.empty}>{ui.readOnly ? '查看模式不展示或操作 API 密钥。' : ui.error ? '密钥暂时无法读取，请点击刷新重试。' : '还没有 API 密钥。创建一个密钥，即可从你的应用调用本站视频模型。'}</p> : <ul className={styles.keyList}>
        {ui.keys.map(key => <li key={key.id} className={styles.keyRow}>
          <div className={styles.keyIdentity}><strong>{key.name}</strong><code>{key.masked}</code></div>
          <div className={styles.keyDate}><small>创建时间</small><time>{key.created}</time></div>
          <div className={styles.keyStatus}><span className={styles.status} data-active={!key.revokedAt}>{key.revokedAt ? '已撤销' : '有效'}</span>{key.revoked && <small>{key.revoked}</small>}</div>
          <button type="button" className={styles.revoke} disabled={!!key.revokedAt || ui.loading || ui.busy || ui.readOnly} onClick={() => ui.requestRevoke(key)} aria-label={`撤销密钥 ${key.name}`}>撤销</button>
        </li>)}
      </ul>}
      <footer className={styles.panelNote}>完整密钥仅在创建时显示一次。列表只保留前缀；密钥遗失时请撤销并重新创建。</footer>
    </section>
    <ApiIntegrationGuide ui={ui} />
    <ApiKeyDialogs ui={ui} />
  </div></div>
}
