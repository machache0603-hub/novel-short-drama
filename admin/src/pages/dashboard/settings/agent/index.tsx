import SectionCard from '../../../../components/SectionCard'
import ErrorBanner from '../../../../components/ErrorBanner'
import ui from '../../../../styles/ui.module.css'
import { usePermissions } from '../../../../hooks/usePermissions'
import { useAgentSettings } from './logic/useAgentSettings'
import styles from './styles/agentSettings.module.css'
export default function AgentSettingsPage() {
  const settings = useAgentSettings()
  const { can } = usePermissions()
  return <SectionCard title="智能助手" label="智能助手设置" description="设置画布助手的技能、文本模型和每个对话的费用上限。所有画布编辑仍需用户预览并确认。" busy={settings.loading || settings.saving} footer={<><span>设置带版本校验；冲突时请重新加载后再保存。生成、上传和提交批次工具未开放。</span><div className={ui.actions}><button className={ui.btn} onClick={() => void settings.reload()} disabled={settings.loading || settings.saving}>重新加载助手设置</button><button className={`${ui.btn} ${ui.primary}`} onClick={() => void settings.save()} disabled={settings.disabled || !settings.dirty || !can('settings.agent')}>保存助手设置</button></div></>}>
    {settings.error && <ErrorBanner message={settings.error} />}{settings.message && <p className={ui.success} role="status">{settings.message}</p>}
    <fieldset className={styles.fields} disabled={settings.disabled || !can('settings.agent')}><legend>技能</legend>{settings.data?.catalog.skills.map(skill => <label key={skill.id} className={styles.choice}><input type="checkbox" checked={settings.form?.enabledSkills.includes(skill.id) ?? false} onChange={event => settings.skill(skill.id, event.target.checked)} /><span>{skill.title}<small>{skill.id}</small></span></label>)}</fieldset>
    <fieldset className={styles.fields} disabled={settings.disabled || !can('settings.agent')}><legend>可用文本模型</legend><p className={ui.hint}>不指定列表时，开放每位用户自己可见的全部文本模型。模型目录和凭据权限保持原规则。</p><button className={ui.btn} onClick={settings.unrestricted}>开放全部可见文本模型</button><div className={styles.models}>{settings.options.map(model => <label key={model.ref} className={styles.choice}><input type="checkbox" checked={model.checked} onChange={event => settings.model(model.ref, event.target.checked)} /><span>{model.label}</span></label>)}</div><p className={ui.hint}>{settings.form?.models.length ? '仅开放已勾选的模型' : '当前开放全部用户可见模型'}</p></fieldset>
    <fieldset className={ui.form} disabled={settings.disabled || !can('settings.agent')}><legend className={ui.srOnly}>模型与费用</legend><div className={ui.fieldGrid}>
      <label className={ui.field}>默认模型<select value={settings.form?.defaultModel ?? ''} onChange={event => settings.defaultModel(event.target.value)}><option value="">使用第一个可见模型</option>{settings.defaults.map(model => <option key={model.ref} value={model.ref}>{model.label}</option>)}</select></label>
      <label className={ui.field}>单次对话费用上限（元）<input type="number" min="0.000001" max="100" step="0.01" value={settings.limit} onChange={event => settings.setLimit(event.target.value)} /><small>默认 ¥1，包含已结算费用及待核对预留。每次调用按真实 Token 结算。</small></label>
    </div></fieldset>
  </SectionCard>
}
