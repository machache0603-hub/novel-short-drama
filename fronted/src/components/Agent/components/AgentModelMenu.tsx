import type { KeyboardEvent, ReactNode } from 'react'
import type { AgentSession } from '../logic/useAgentSession'
import AgentIcon from './AgentIcons'
import styles from '../styles/modelMenu.module.css'

// DOM 回调句柄以窄化 props 接收，避免把控制器对象当作 ref 使用。
function Trigger({ setEl, className, title, model, expanded, disabled, onClick, onKey, children }: { setEl: (el: HTMLButtonElement | null) => void; className: string; title: string; model: string; expanded: boolean; disabled: boolean; onClick: () => void; onKey: (event: KeyboardEvent<HTMLButtonElement>) => void; children: ReactNode }) {
  return <button ref={setEl} type="button" className={className} title={title} aria-label="助手模型" aria-haspopup="menu" aria-expanded={expanded} aria-controls="agent-model-menu" disabled={disabled} onClick={onClick} onKeyDown={onKey} data-model={model} data-agent-model-menu>{children}</button>
}
function Popup({ setEl, className, onKey, children }: { setEl: (el: HTMLDivElement | null) => void; className: string; onKey: (event: KeyboardEvent<HTMLElement>) => void; children: ReactNode }) {
  return <div ref={setEl} className={className} onKeyDown={onKey} data-agent-model-menu>{children}</div>
}

// 输入区底栏的模型按钮：显示当前模型名，我的模型带“我的”标记。
export function AgentModelTrigger({ ui }: { ui: AgentSession }) {
  const menu = ui.modelMenu
  return <Trigger setEl={menu.setTrigger} className={styles.trigger} title={ui.modelTitle} model={ui.model} expanded={menu.open} disabled={ui.busy} onClick={menu.toggle} onKey={menu.triggerKey}>
    <AgentIcon name="models" className={styles.triggerIcon} />
    <span className={styles.triggerName}>{ui.modelName || '选择模型'}</span>
    {ui.personalModel && <span className={styles.badge}>我的</span>}
    <AgentIcon name="chevron" className={styles.triggerChevron} />
  </Trigger>
}

// 向上展开的模型菜单：分组列出模型与售价，选中项打勾；底部进入“设置 → 我的模型”。
export function AgentModelPopup({ ui }: { ui: AgentSession }) {
  const menu = ui.modelMenu, view = ui.modelMenuView
  if (!menu.open) return null
  return <Popup setEl={menu.setMenu} className={styles.popup} onKey={menu.menuKey}>
    <div className={styles.head}><strong>选择模型</strong><small>{view.count} 个可用</small></div>
    {view.searchable && <label className={styles.search}><AgentIcon name="search" /><input value={menu.query} onChange={event => menu.setQuery(event.target.value)} placeholder="搜索模型名称或价格" aria-label="搜索模型" /></label>}
    <div id="agent-model-menu" className={styles.menu} role="menu" aria-label="助手模型">
      {view.groups.map(group => <div key={group.key} className={styles.group} role="group" aria-label={group.label}>
        <div className={styles.groupLabel} aria-hidden="true">{group.label}</div>
        {group.items.map(item => <button key={item.ref} type="button" role="menuitemradio" data-ref={item.ref} aria-checked={item.ref === ui.model} className={styles.item} onClick={() => menu.pick(item.ref)} title={item.detail || item.price}>
          <span className={styles.check}>{item.ref === ui.model && <AgentIcon name="check" />}</span>
          <span className={styles.itemText}><b>{item.name}</b><small>{item.price}</small></span>
          {item.tags.map(tag => <em key={tag} className={styles.tag}>{tag}</em>)}
        </button>)}
        {group.empty && <p className={styles.empty}>{group.empty}</p>}
      </div>)}
      {view.noMatch && <p className={styles.empty}>没有匹配的模型</p>}
      {view.hidden > 0 && <button type="button" role="menuitem" className={styles.more} onClick={() => menu.showMore(view.count - view.hidden)}>
        <span>更多模型…</span><small>还有 {view.hidden} 个</small><AgentIcon name="chevron" />
      </button>}
      {ui.canManageModels && <>
        <div className={styles.divider} role="separator" />
        <button type="button" role="menuitem" className={styles.manage} onClick={menu.manage}>
          <AgentIcon name="settings" />
          <span><b>管理我的模型</b><small>在设置中添加自己的 API 地址、Key 和模型</small></span>
        </button>
      </>}
    </div>
  </Popup>
}
