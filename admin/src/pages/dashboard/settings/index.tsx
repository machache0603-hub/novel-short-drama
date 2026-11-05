import ExampleCanvas from './components/ExampleCanvas'
import MailSettings from './components/MailSettings'
import ConcurrencySettings from './components/ConcurrencySettings'
import styles from './styles/settings.module.css'

export default function SettingsPage() {
  return (
    <section className={styles.page}>
      <header className={styles.header}><div><p className={styles.eyebrow}>SYSTEM SETTINGS</p><h1>系统设置</h1><p>管理平台的任务并发、示例画布、邮件服务与注册说明。</p></div></header>
      <ConcurrencySettings />
      <div className={styles.card}><h2>注册与邀请关系</h2><p>用户通过手机或邮箱验证码注册，邀请码为选填项，用于记录邀请人，不替代验证码。</p><p>每个账号拥有自己的邀请码。可在「用户管理」查看个人邀请码和邀请人账号 ID；用户也可在侧边栏复制自己的邀请码。</p></div>
      <ExampleCanvas />
      <MailSettings />
    </section>
  )
}
