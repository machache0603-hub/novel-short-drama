import type { AgentSession } from '../logic/useAgentSession'
import AgentIcon from './AgentIcons'
import AgentMyModels from './AgentMyModels'
import { AccountDialog } from './AgentAccountSurface'
import styles from '../styles/agentAccount.module.css'

function Toggle({ label, checked, onClick }: { label: string; checked: boolean; onClick?: () => void }) {
  return <button type="button" role="switch" aria-label={label} aria-checked={checked} className={styles.switch} onClick={onClick}><span /></button>
}

// 设置页：覆盖在助手面板内，保留当前画布和对话。宽面板左侧为分类（个人信息 / 通用 / 我的模型），窄面板改为顶部分段。
// 我的模型在这里维护，保存后出现在输入区的模型菜单里；退出登录为单独的确认卡片。
export default function AgentAccountPanel({ ui }: { ui: AgentSession }) {
  const account = ui.account
  if (!account.page) return null
  const logout = account.page === 'logout'
  return <AccountDialog setEl={account.setDialog} className={styles.overlay} title={account.title} onKey={account.dialogKey}>
    <header className={styles.head}>
      <div className={styles.headTitle}><small>{logout ? '账户' : '设置'}</small><h2>{account.title}</h2></div>
      <button type="button" className={styles.close} onClick={account.closePage} disabled={ui.myModels.busy} aria-label={`关闭${account.title}`} title="关闭（Esc）"><AgentIcon name="close" /></button>
    </header>
    {logout ? <div className={styles.logoutWrap}><div className={styles.logout}>
      <span className={styles.logoutMark}><AgentIcon name="logout" /></span>
      <h3>退出当前账号？</h3>
      <p>退出前会保存当前画布，已保存的对话会保留。{ui.busy && '正在进行的助手回答会中断。'}</p>
      <div><button type="button" onClick={account.closePage}>取消</button><button type="button" className={styles.primary} onClick={account.confirmLogout}>确认退出</button></div>
    </div></div>
      : <div className={styles.shell}>
        <nav className={styles.nav} aria-label="设置分类">
          {account.tabs.map(tab => <button key={tab.id} type="button" aria-current={tab.current ? 'page' : undefined} onClick={() => account.showTab(tab.id)} disabled={ui.myModels.busy && !tab.current}><AgentIcon name={tab.icon} /><span>{tab.label}</span></button>)}
        </nav>
        <div className={styles.content}>
          {account.page === 'profile' && <div className={styles.page}>
            <section className={styles.hero}>
              <span className={styles.profileAvatar}>{account.initial}</span>
              <div><h3>{account.name}</h3><p>{account.subtitle}</p></div>
            </section>
            <h4 className={styles.sectionTitle}>账户资料</h4>
            <dl className={styles.card}>{account.fields.map(field => <div key={field.label} className={styles.field}><dt>{field.label}</dt><dd>{field.value}</dd></div>)}</dl>
            {account.inviteCode && <>
              <h4 className={styles.sectionTitle}>邀请</h4>
              <div className={styles.card}><div className={styles.row}><div><strong>我的邀请码</strong><small className={styles.code}>{account.inviteCode}</small></div><button type="button" className={styles.action} onClick={account.copyInvite}><AgentIcon name={account.copied ? 'check' : 'copy'} />{account.copied ? '已复制' : '复制'}</button></div></div>
            </>}
          </div>}
          {account.page === 'settings' && <div className={styles.page}>
            <h4 className={styles.sectionTitle}>外观</h4>
            <div className={styles.card}>
              <div className={styles.row}><div><strong>深色主题</strong><small>与画布及网站共用主题，刷新后保留</small></div><Toggle label="深色主题" checked={account.theme === 'dark'} onClick={account.toggleTheme} /></div>
            </div>
            <h4 className={styles.sectionTitle}>助手窗口</h4>
            <div className={styles.card}>
              <div className={styles.row}><div><strong>停靠到右侧</strong><small>覆盖在画布上，可随时切回浮动窗口</small></div><Toggle label="停靠到右侧" checked={ui.docked} onClick={() => ui.setDocked(!ui.docked)} /></div>
              <div className={styles.row}><div><strong>对话列表</strong><small>宽窗口显示在左侧，窄窗口从标题打开</small></div><Toggle label="显示对话列表" checked={ui.sidebarOpen} onClick={ui.toggleSidebar} /></div>
              <div className={styles.row}><div><strong>悬浮按钮</strong><small>隐藏后仍可按 Ctrl / ⌘ + J 打开</small></div><Toggle label="显示助手悬浮按钮" checked={!ui.launcherHidden} onClick={ui.launcherHidden ? ui.showLauncher : ui.hideLauncher} /></div>
              <div className={styles.row}><div><strong>恢复窗口布局</strong><small>恢复浮动位置、大小和对话列表宽度</small></div><button type="button" className={styles.action} onClick={ui.resetAccountLayout}><AgentIcon name="retry" />恢复默认</button></div>
            </div>
            {!account.viewOnly && <>
              <h4 className={styles.sectionTitle}>模型</h4>
              <div className={styles.card}>
                <div className={styles.row}><div><strong>我的模型</strong><small>添加自己的 API 地址、Key 和模型 ID，保存后可在输入框下方的模型菜单中选择</small></div><button type="button" className={styles.action} onClick={() => account.showTab('models')}>管理<AgentIcon name="chevron" className={styles.forward} /></button></div>
              </div>
            </>}
          </div>}
          {account.page === 'models' && <AgentMyModels ui={ui.myModels} />}
        </div>
      </div>}
  </AccountDialog>
}
