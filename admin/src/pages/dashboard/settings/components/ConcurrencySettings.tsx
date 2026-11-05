import { useConcurrencySettings } from '../logic/useConcurrencySettings'
import styles from '../styles/concurrencySettings.module.css'

export default function ConcurrencySettings() {
  const settings = useConcurrencySettings()
  return (
    <section className={styles.card} aria-label="任务并发设置" aria-busy={settings.loading || settings.saving}>
      <header className={styles.header}>
        <div><h2>任务并发</h2><p>限制同时执行的任务数量，超出额度的任务等待空位后继续执行。</p></div>
        <span className={styles.badge}>{settings.loading ? '加载中' : settings.saved ? '即时生效' : '未加载'}</span>
      </header>
      {settings.saved && <p className={styles.effective}>默认单用户 {settings.saved.perUser} 个 · 每服务商 {settings.saved.perProvider} 个</p>}
      {settings.error && <p className={styles.error} role="alert">{settings.error}</p>}
      {settings.message && <p className={styles.message} role="status">{settings.message}</p>}
      <fieldset disabled={settings.disabled} className={styles.fields}>
        <legend className={styles.legend}>并发上限</legend>
        <div className={styles.grid}>
          <label htmlFor="concurrency-user">默认单用户最大并发
            <input id="concurrency-user" type="number" inputMode="numeric" min={1} max={64} step={1} value={settings.form.perUser} onChange={e => settings.change('perUser', e.target.value)} aria-describedby="concurrency-user-help" />
            <small id="concurrency-user-help">仅用于未单独设置的用户，范围 1–64。可在“用户管理 → 并发设置”为指定用户单独配置。</small>
          </label>
          <label htmlFor="concurrency-provider">同一服务商最大并发
            <input id="concurrency-provider" type="number" inputMode="numeric" min={1} max={64} step={1} value={settings.form.perProvider} onChange={e => settings.change('perProvider', e.target.value)} aria-describedby="concurrency-provider-help" />
            <small id="concurrency-provider-help">同一接口来源的模型跨用户共享，范围 1–64。</small>
          </label>
        </div>
      </fieldset>
      <p className={styles.help}>提高上限会放行等待任务；降低上限会让正在执行的任务完成，再按新上限放行。设置在服务重启后保留。</p>
      <footer className={styles.footer}>
        <button type="button" className={styles.reload} onClick={settings.reload} disabled={settings.loading || settings.saving}>重新加载</button>
        <button type="button" className={styles.save} onClick={settings.save} disabled={settings.disabled || !settings.dirty}>{settings.saving ? '保存中…' : '保存并发设置'}</button>
      </footer>
    </section>
  )
}
