import type { AgentSession } from '../logic/useAgentSession'
import { AgentInput } from './AgentSurface'
import AgentIcon, { AgentStopIcon } from './AgentIcons'
import ReferenceMentionMenu from '../../ReferenceMentionMenu'
import { AgentModelPopup, AgentModelTrigger } from './AgentModelMenu'
import { PopoverMenu, PopoverTrigger } from './AgentPopover'
import styles from '../styles/agent.module.css'
import pop from '../styles/modelMenu.module.css'

interface Props { ui: AgentSession; label: string }

// 输入区（桌面对话应用式）：附带的页面上下文显示为输入框上方的附件卡片；
// 下方工具行左侧为“+”菜单（附带当前页面、引用画布任务）与模式菜单（问答 / 操作画布），右侧为模型按钮与发送；
// 每个菜单与自己的按钮放在同一定位容器中，贴着按钮向上展开。不能发送的原因显示在发送按钮的提示里；模型按钮左侧的圆环显示本对话的上下文 / Token 用量。
export default function AgentComposer({ ui, label }: Props) {
  return <div className={styles.composer} data-busy={ui.busy} data-agent-composer>
    {ui.mentions.length > 0 && <div className={styles.mentionSlot}><ReferenceMentionMenu inline items={ui.mentionItems} active={ui.mentionActive % ui.mentions.length} onPick={ui.pickMention} onHover={ui.setMentionActive} hint="@ 引用画布任务 · ↑↓ 选择 · Enter 确认" /></div>}
    {ui.context && <div className={styles.attachments}>
      <span className={styles.attachment} title={label}>
        <span className={styles.attachmentIcon}><AgentIcon name="canvas" /></span>
        <span className={styles.attachmentText}><b>页面上下文</b><small>{label}</small></span>
        <button type="button" onClick={() => ui.setContext(false)} aria-label="移除页面上下文" title="不附带当前页面"><AgentIcon name="close" /></button>
      </span>
    </div>}
    <AgentInput setEl={ui.setInputEl} value={ui.input} onChange={ui.setInput} onKey={ui.onKey} />
    <div className={styles.composerBar}>
      <div className={styles.anchor}>
        <PopoverTrigger name="plus" setEl={ui.plusMenu.setTrigger} className={styles.toolButton} label="添加内容" expanded={ui.plusMenu.open} onClick={ui.plusMenu.toggle}><AgentIcon name="plus" /></PopoverTrigger>
        {ui.plusMenu.open && <PopoverMenu name="plus" setEl={ui.plusMenu.setMenu} className={pop.optionsPopup} label="添加内容" onKey={ui.plusMenu.menuKey}>
          <button type="button" role="menuitemcheckbox" aria-checked={ui.context} aria-label="附带当前页面" className={pop.option} onClick={ui.toggleContextFromMenu}>
            <AgentIcon name="canvas" /><span><b>附带当前页面</b><small>发送页面摘要，不含提示词全文和素材</small></span>{ui.context && <AgentIcon name="check" className={pop.optionCheck} />}
          </button>
          {ui.canMention && <button type="button" role="menuitem" aria-label="引用画布任务" className={pop.option} onClick={ui.insertMention}>
            <AgentIcon name="locate" /><span><b>引用画布任务</b><small>输入 @ 选择任务，回答会结合该任务</small></span>
          </button>}
        </PopoverMenu>}
      </div>
      <div className={styles.anchor}>
        <PopoverTrigger name="mode" setEl={ui.modeMenu.setTrigger} className={styles.modeButton} label={`助手模式：${ui.modeLabel}`} title={ui.mode === 'operate' ? ui.operateHint : '问答：不改动画布'} expanded={ui.modeMenu.open} disabled={ui.busy} onClick={ui.modeMenu.toggle}>
          <AgentIcon name={ui.mode === 'operate' ? 'pencil' : 'chat'} /><span>{ui.modeLabel}</span><AgentIcon name="chevron" className={styles.modeChevron} />
        </PopoverTrigger>
        {ui.modeMenu.open && <PopoverMenu name="mode" setEl={ui.modeMenu.setMenu} className={pop.optionsPopup} label="助手模式" onKey={ui.modeMenu.menuKey}>
          <button type="button" role="menuitemradio" aria-checked={ui.mode === 'ask'} aria-label="问答" className={pop.option} onClick={() => ui.pickMode('ask')}>
            <AgentIcon name="chat" /><span><b>问答</b><small>回答画布用法、分析任务，不改动画布</small></span>{ui.mode === 'ask' && <AgentIcon name="check" className={pop.optionCheck} />}
          </button>
          <button type="button" role="menuitemradio" aria-checked={ui.mode === 'operate'} aria-label="操作画布" className={pop.option} onClick={() => ui.pickMode('operate')} disabled={!ui.canOperate} title={ui.operateHint}>
            <AgentIcon name="pencil" /><span><b>操作画布</b><small>{ui.operateHint}</small></span>{ui.mode === 'operate' && <AgentIcon name="check" className={pop.optionCheck} />}
          </button>
        </PopoverMenu>}
      </div>
      <span className={styles.spacer} />
      {ui.tokens.known && <span className={styles.tokenMeter} data-high={ui.tokens.high} role="img" aria-label={ui.tokens.title} title={ui.tokens.title}>
        <svg viewBox="0 0 18 18" width="16" height="16" aria-hidden="true"><circle cx="9" cy="9" r="7" className={styles.tokenTrack} /><circle cx="9" cy="9" r="7" className={styles.tokenArc} strokeDasharray={ui.tokens.dash} /></svg>
        <span>{ui.tokens.label}</span>
      </span>}
      <div className={styles.anchor}>
        <AgentModelTrigger ui={ui} />
        <AgentModelPopup ui={ui} />
      </div>
      {ui.busy
        ? <button type="button" className={styles.stop} onClick={() => void ui.stop()} aria-label="停止" title="停止本轮"><AgentStopIcon /></button>
        : <button type="button" className={styles.send} onClick={() => void ui.send()} disabled={!ui.canSend} aria-label="发送" title={ui.sendTitle}><AgentIcon name="send" /></button>}
    </div>
  </div>
}
