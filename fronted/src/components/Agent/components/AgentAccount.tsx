import type { AgentAccountController } from '../logic/useAgentAccount'
import AgentIcon from './AgentIcons'
import { AccountMenu, AccountTrigger } from './AgentAccountSurface'
import styles from '../styles/agentAccount.module.css'

// 左栏底部的账户入口；左栏隐藏时一起隐藏（设置可从“···”菜单进入），窄屏时为底部账户栏。
export default function AgentAccount({ ui, sidebar }: { ui: AgentAccountController; sidebar: boolean }) {
  if (!ui.available) return null
  return <div className={styles.account} data-sidebar={sidebar} data-agent-account>
    <AccountTrigger setEl={ui.setTrigger} className={styles.trigger} onClick={ui.toggleMenu} label={`账户菜单：${ui.name}`} expanded={ui.menuOpen}>
      <span className={styles.avatar} aria-hidden="true">{ui.initial}</span>
      <span className={styles.identity}><strong>{ui.name}</strong><small>{ui.subtitle}</small></span>
      <AgentIcon name="chevron" className={styles.chevron} />
    </AccountTrigger>
    {ui.menuOpen && <AccountMenu setEl={ui.setMenu} className={styles.menu} onKey={ui.menuKey}>
      <div className={styles.menuIdentity}><strong>{ui.name}</strong><small>{ui.subtitle}</small></div>
      {!ui.viewOnly && <>
        <button type="button" role="menuitem" onClick={ui.showProfile}><AgentIcon name="person" />个人信息</button>
        <button type="button" role="menuitem" onClick={() => ui.showModels()}><AgentIcon name="models" />我的模型</button>
        <button type="button" role="menuitem" onClick={ui.showWallet}><AgentIcon name="wallet" />我的余额</button>
        <div className={styles.divider} role="separator" />
      </>}
      <button type="button" role="menuitem" onClick={ui.showSettings}><AgentIcon name="settings" />设置<span>外观、窗口与模型</span></button>
      <a role="menuitem" href="#/docs?topic=workflow&section=agent" target="_blank" rel="noopener noreferrer" onClick={() => ui.closeMenu()}><AgentIcon name="help" />使用帮助<AgentIcon name="external" /></a>
      {!ui.viewOnly && <><div className={styles.divider} role="separator" /><button type="button" role="menuitem" onClick={ui.askLogout}><AgentIcon name="logout" />退出登录</button></>}
    </AccountMenu>}
  </div>
}
