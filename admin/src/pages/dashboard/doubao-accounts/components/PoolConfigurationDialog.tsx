import type { PoolConfigurationUI } from '../logic/usePoolConfiguration'
import styles from '../styles/poolConfiguration.module.css'

type Props = { ui: PoolConfigurationUI; setDialogEl: (el: HTMLDialogElement | null) => void }
export default function PoolConfigurationDialog({ ui, setDialogEl }: Props) {
  const form = ui.form
  if (!form) return null
  const pool = form.kind === 'pool'
  return <dialog ref={setDialogEl} className={styles.dialog} aria-labelledby="pool-configuration-title" onCancel={ui.onCancel}>
    <header><div><h2 id="pool-configuration-title">{pool ? '账号池设置' : '设置账号'}</h2><p>{pool ? '统一设置网站账号池的开放状态、按次价格和并发数量。' : `配置账号“${ui.account?.name ?? form.name}”的启停、型号和优先级。`}</p></div><button type="button" disabled={ui.busy} onClick={ui.close} aria-label="关闭设置">×</button></header>
    <form onSubmit={ui.onSubmit}>
      <div className={styles.content}>
        {ui.error && <p role="alert" className={styles.error}>{ui.error}</p>}
        {ui.message && <p role="status" className={styles.message}>{ui.message}</p>}
        <fieldset disabled={ui.busy}>
          {pool ? <>
            <p className={styles.hint}>排队中 {ui.queued} · 处理中 {ui.active}</p>
            <label className={styles.check}><input type="checkbox" checked={form.enabled} onChange={event => ui.change('enabled', event.target.checked)} />向网站用户开放账号池</label>
            <div className={styles.fields}>
              <label>Seedance 2.0 · 元 / 次<input inputMode="decimal" value={form.standard} placeholder="留空不开放该型号" onChange={event => ui.change('standard', event.target.value)} /></label>
              <label>Seedance 2.0 Fast · 元 / 次<input inputMode="decimal" value={form.fast} placeholder="留空不开放该型号" onChange={event => ui.change('fast', event.target.value)} /></label>
              <label>转发准备并发上限<input type="number" min="1" max="100" step="1" required value={form.prepareConcurrency} onChange={event => ui.change('prepareConcurrency', event.target.value)} /></label>
              <label>同时生成数<input type="number" min="1" max="16" step="1" required value={form.concurrency} onChange={event => ui.change('concurrency', event.target.value)} /></label>
            </div>
            <p className={styles.hint}>转发准备上限由全站个人账号与网站号池共享；整批全部准备完成后，在各自豆包画布一次发送全部任务，不按该上限拆组。旧“同时生成数”用于单项及旧版批次。</p>
            <p className={styles.hint}>提交时预占余额，成片保存后结算，失败或结束等待时释放预占。改价仅影响新任务；账号还需单独启用。</p>
          </> : <>
            <label className={styles.check}><input type="checkbox" checked={form.enabled} disabled={!form.enabled && !!ui.enableIssue} onChange={event => ui.change('enabled', event.target.checked)} />启用该账号</label>
            {ui.enableIssue && <p className={styles.hint}>{ui.enableIssue}。可先停用并保存其他配置。</p>}
            <div className={styles.fields}>
              <label className={styles.full}>账号名称<input maxLength={40} required value={form.name} onChange={event => ui.change('name', event.target.value)} /></label>
              <label>优先级<input type="number" min="0" max="999" step="1" required value={form.priority} onChange={event => ui.change('priority', event.target.value)} /></label>
            </div>
            <div className={styles.models} role="group" aria-label="账号可用型号"><span>可用型号</span>{ui.models.map(model => <label className={styles.check} key={model.id}><input type="checkbox" checked={form.models.includes(model.id)} onChange={event => ui.toggleModel(model.id, event.target.checked)} />{model.label}</label>)}</div>
            <p className={styles.hint}>仅在豆包明确提示额度用完后暂停该账号的新提交，北京时间次日 00:00 允许重新尝试；本站不预设每日次数上限。优先级数字越小越先使用。停用后不再分配新任务，已有任务保留。</p>
          </>}
        </fieldset>
      </div>
      <footer><button type="button" disabled={ui.busy} onClick={ui.reloadDraft} title="读取并替换当前表单中的未保存输入">读取最新设置</button><div><button type="button" disabled={ui.busy} onClick={ui.close}>取消</button><button type="submit" className={styles.primary} disabled={ui.busy}>{ui.busy ? '正在保存…' : pool ? '保存设置' : '保存账号'}</button></div></footer>
    </form>
  </dialog>
}
