import SectionCard from '../../../../components/SectionCard'
import StatusPill from '../../../../components/StatusPill'
import { usePermissions } from '../../../../hooks/usePermissions'
import ui from '../../../../styles/ui.module.css'
import { useConcurrencySettings } from '../logic/useConcurrencySettings'

export default function ConcurrencySettings() {
  const settings = useConcurrencySettings()
  const { can } = usePermissions()
  const locked = !can('settings.concurrency')
  return (
    <SectionCard
      label="任务并发设置"
      busy={settings.loading || settings.saving}
      title="任务并发"
      description="限制同时执行的任务数量，超出额度的任务等待空位后继续执行。"
      actions={<StatusPill tone={settings.saved ? 'success' : 'neutral'}>{settings.loading ? '加载中' : settings.saved ? '即时生效' : '未加载'}</StatusPill>}
      footer={<>
        <span>提高上限会放行等待任务；降低上限会让正在执行的任务完成，再按新上限放行。设置在服务重启后保留。</span>
        <div className={ui.actions}>
          <button type="button" className={ui.btn} onClick={settings.reload} disabled={settings.loading || settings.saving}>重新加载</button>
          <button type="button" className={`${ui.btn} ${ui.primary}`} onClick={settings.save} disabled={settings.disabled || !settings.dirty || locked}>{settings.saving ? '保存中…' : '保存并发设置'}</button>
        </div>
      </>}
    >
      {settings.saved && <p className={ui.notice}>当前生效：默认单用户 {settings.saved.perUser} 个 · 每服务商 {settings.saved.perProvider} 个</p>}
      {settings.error && <p className={ui.error} role="alert">{settings.error}</p>}
      {settings.message && <p className={ui.success} role="status">{settings.message}</p>}
      <fieldset disabled={settings.disabled || locked} className={ui.form}>
        <legend className={ui.srOnly}>并发上限</legend>
        <div className={ui.fieldGrid}>
          <label className={ui.field} htmlFor="concurrency-user">默认单用户最大并发
            <input id="concurrency-user" type="number" inputMode="numeric" min={1} max={64} step={1} value={settings.form.perUser} onChange={e => settings.change('perUser', e.target.value)} aria-describedby="concurrency-user-help" />
            <small id="concurrency-user-help">仅用于未单独设置的用户，范围 1–64。可在“用户管理 → 更多 → 并发设置”为指定用户单独配置。</small>
          </label>
          <label className={ui.field} htmlFor="concurrency-provider">同一服务商最大并发
            <input id="concurrency-provider" type="number" inputMode="numeric" min={1} max={64} step={1} value={settings.form.perProvider} onChange={e => settings.change('perProvider', e.target.value)} aria-describedby="concurrency-provider-help" />
            <small id="concurrency-provider-help">同一接口来源的模型跨用户共享，范围 1–64。</small>
          </label>
        </div>
      </fieldset>
    </SectionCard>
  )
}
