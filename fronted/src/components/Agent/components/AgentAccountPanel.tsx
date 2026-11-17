import type { AgentSession } from '../logic/useAgentSession'
import AgentIcon from './AgentIcons'
import { AccountDialog } from './AgentAccountSurface'
import styles from '../styles/agentAccount.module.css'

// 个人资料和偏好设置使用助手内部弹层，保留当前画布和对话。
export default function AgentAccountPanel({ ui }: { ui: AgentSession }) {
  const account = ui.account
  if (!account.page) return null
  return <AccountDialog setEl={account.setDialog} className={styles.overlay} title={account.title} onKey={account.dialogKey}>
    <header className={styles.head}><div><small>智能助手</small><h2>{account.title}</h2></div><button type="button" onClick={account.closePage} aria-label={`关闭${account.title}`}><AgentIcon name="close" /></button></header>
    <div className={styles.content}>
      {account.page === 'profile' && <>
        <div className={styles.profile}><span className={styles.profileAvatar}>{account.initial}</span><div><h3>{account.name}</h3><p>{account.subtitle}</p></div></div>
        <dl className={styles.fields}>{account.fields.map(field => <div key={field.label}><dt>{field.label}</dt><dd>{field.value}</dd></div>)}</dl>
        {account.inviteCode && <div className={styles.setting}><div><strong>我的邀请码</strong><small>{account.inviteCode}</small></div><button type="button" onClick={account.copyInvite}>{account.copied ? '已复制' : '复制'}</button></div>}
      </>}
      {account.page === 'settings' && <>
        <h3 className={styles.sectionTitle}>外观</h3>
        <div className={styles.setting}><div><strong>深色主题</strong><small>与画布及网站共用主题，刷新后保留</small></div><button type="button" role="switch" aria-label="深色主题" aria-checked={account.theme === 'dark'} className={styles.switch} onClick={account.toggleTheme}><span /></button></div>
        <h3 className={styles.sectionTitle}>助手窗口</h3>
        <div className={styles.setting}><div><strong>停靠到右侧</strong><small>覆盖在画布上，可随时切回浮动窗口</small></div><button type="button" role="switch" aria-label="停靠到右侧" aria-checked={ui.docked} className={styles.switch} onClick={() => ui.setDocked(!ui.docked)}><span /></button></div>
        <div className={styles.setting}><div><strong>对话列表</strong><small>宽窗口显示在左侧，窄窗口从标题打开</small></div><button type="button" role="switch" aria-label="显示对话列表" aria-checked={ui.sidebarOpen} className={styles.switch} onClick={ui.toggleSidebar}><span /></button></div>
        <div className={styles.setting}><div><strong>悬浮按钮</strong><small>隐藏后仍可按 Ctrl / ⌘ + J 打开</small></div><button type="button" role="switch" aria-label="显示助手悬浮按钮" aria-checked={!ui.launcherHidden} className={styles.switch} onClick={ui.launcherHidden ? ui.showLauncher : ui.hideLauncher}><span /></button></div>
        <div className={styles.setting}><div><strong>恢复窗口布局</strong><small>恢复浮动位置、大小和对话列表宽度</small></div><button type="button" onClick={ui.resetAccountLayout}>恢复默认</button></div>
        {!account.viewOnly && <><h3 className={styles.sectionTitle}>模型连接</h3><button type="button" className={styles.modelLink} onClick={account.showModels}><AgentIcon name="models" /><span><strong>管理我的模型</strong><small>配置自己的 API 地址和 Key</small></span><AgentIcon name="external" /></button></>}
      </>}
      {account.page === 'logout' && <div className={styles.logout}><AgentIcon name="logout" /><h3>退出当前账号？</h3><p>退出前会保存当前画布，已保存的对话会保留。{ui.busy && '正在进行的助手回答会中断。'}</p><div><button type="button" onClick={account.closePage}>取消</button><button type="button" className={styles.primary} onClick={account.confirmLogout}>确认退出</button></div></div>}
    </div>
  </AccountDialog>
}
