import SectionCard from '../../../../components/SectionCard'
import StatusPill from '../../../../components/StatusPill'
import { usePermissions } from '../../../../hooks/usePermissions'
import ui from '../../../../styles/ui.module.css'
import { useMailSettings } from '../logic/useMailSettings'

export default function MailSettings() {
  const mail = useMailSettings()
  const { can } = usePermissions()
  const locked = !can('settings.mail')
  return (
    <SectionCard
      label="邮件服务配置"
      title="邮件服务"
      description="用于邮箱注册、验证码登录和找回密码，保存后立即生效。"
      actions={<StatusPill tone={mail.saved?.enabled ? 'success' : 'neutral'}>{mail.loading ? '加载中' : mail.saved?.enabled ? '已启用' : '未启用'}</StatusPill>}
    >
      {mail.error && <p className={ui.error} role="alert">{mail.error}</p>}
      {mail.message && <p className={ui.success} role="status">{mail.message}</p>}
      {!mail.loading && !mail.saved && <div><button type="button" className={ui.btn} onClick={mail.reload}>重新加载</button></div>}
      <fieldset disabled={mail.disabled || locked} className={ui.form}>
        <label className={ui.check}><input type="checkbox" role="switch" checked={mail.form.enabled} onChange={e => mail.change('enabled', e.target.checked)} />启用 SMTP 邮件发送</label>
        <div className={ui.fieldGrid}>
          <label className={ui.field}>SMTP 服务器<input value={mail.form.host} onChange={e => mail.change('host', e.target.value)} placeholder="例如 smtp.qq.com" maxLength={253} autoComplete="off" /></label>
          <label className={ui.field}>SMTP 端口<input value={mail.form.port} onChange={e => mail.change('port', e.target.value)} inputMode="numeric" placeholder="465" maxLength={5} /><small>465 使用 SSL/TLS，其余端口要求 STARTTLS（如 587）。</small></label>
          <label className={ui.field}>发件邮箱<input type="email" value={mail.form.user} onChange={e => mail.change('user', e.target.value)} placeholder="用于发送验证码的邮箱" maxLength={254} autoComplete="off" /></label>
          <label className={ui.field}>SMTP 授权码<input type="password" value={mail.form.password} onChange={e => mail.change('password', e.target.value)} placeholder={mail.saved?.hasPassword ? '已设置，留空保留' : '填写邮箱提供的 SMTP 授权码'} maxLength={1024} autoComplete="new-password" /><small>保存后不显示原文；更换服务器或发件邮箱时须重新填写。</small></label>
          <label className={ui.field}>发件人名称<input value={mail.form.fromName} onChange={e => mail.change('fromName', e.target.value)} placeholder="漫剧造梦场" maxLength={100} /></label>
        </div>
        <div className={ui.actions}>
          <button type="button" className={`${ui.btn} ${ui.primary}`} onClick={mail.save}>{mail.saving ? '保存中…' : '保存邮件配置'}</button>
          <span className={ui.hint}>请先在邮箱服务商处开启 SMTP。保存成功表示配置已生效，不代表邮件已成功送达。</span>
        </div>
      </fieldset>
    </SectionCard>
  )
}
