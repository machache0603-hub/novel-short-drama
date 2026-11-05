import type { UserConcurrencyController } from '../logic/useUserConcurrency'
import styles from '../styles/userConcurrencyDialog.module.css'

export default function UserConcurrencyDialog({ view, setDialogEl }: { view: Omit<UserConcurrencyController, 'setDialogEl'>; setDialogEl: (el: HTMLDialogElement | null) => void }) {
  if (!view.selected) return null
  return (
    <dialog ref={setDialogEl} className={styles.dialog} onCancel={view.cancel} aria-labelledby="user-concurrency-title">
      <header><h2 id="user-concurrency-title">用户最大并发</h2><p>{view.selected.nickname} · ID {view.selected.id}</p></header>
      {view.loading && <p role="status">加载中…</p>}
      {view.error && <p className={styles.error} role="alert">{view.error}</p>}
      <fieldset disabled={view.loading || view.saving || !view.saved}>
        <legend>选择并发上限</legend>
        <label className={styles.choice}><input type="radio" name="user-concurrency-mode" checked={view.followDefault} onChange={() => view.setFollowDefault(true)} />跟随默认{view.saved && `（当前 ${view.saved.defaultLimit} 个）`}</label>
        <p className={styles.help}>全局默认值调整后，此用户自动跟随。</p>
        <label className={styles.choice}><input type="radio" name="user-concurrency-mode" checked={!view.followDefault} onChange={() => view.setFollowDefault(false)} />单独设置</label>
        <label className={styles.number} htmlFor="user-concurrency-limit">最大并发
          <input id="user-concurrency-limit" type="number" inputMode="numeric" min={1} max={64} step={1} value={view.limit} onChange={event => view.setLimit(event.target.value)} disabled={view.followDefault} />个
        </label>
        <p className={styles.help}>范围 1–64，同一用户的任务共享。单独设置后不随默认值变化。</p>
      </fieldset>
      <p className={styles.help}>保存后即时生效，调低上限不会终止已运行任务。任务仍受服务商并发上限约束。</p>
      <footer>
        <button type="button" onClick={view.reload} disabled={view.loading || view.saving}>重新加载</button>
        <span />
        <button type="button" onClick={view.close} disabled={view.saving}>取消</button>
        <button type="button" className={styles.primary} onClick={view.save} disabled={view.loading || view.saving || !view.saved}>{view.saving ? '保存中…' : '保存'}</button>
      </footer>
    </dialog>
  )
}
