import type { AgentSession } from '../logic/useAgentSession'
import { AgentInput } from './AgentSurface'
import AgentIcon, { AgentStopIcon } from './AgentIcons'
import ReferenceMentionMenu from '../../ReferenceMentionMenu'
import TextModelSelect from '../../TextModelSelect'
import styles from '../styles/agent.module.css'

interface Props { ui: AgentSession; label: string; readOnlyReason: string }

// 输入区：页面上下文、@ 引用、输入框，以及模式、模型和发送合成的一行；宽窗口时上下文标签移到底栏左侧。
export default function AgentComposer({ ui, label, readOnlyReason }: Props) {
  return <div className={styles.composer} data-busy={ui.busy}>
    {ui.mentions.length > 0 && <div className={styles.mentionSlot}><ReferenceMentionMenu inline items={ui.mentionItems} active={ui.mentionActive % ui.mentions.length} onPick={ui.pickMention} onHover={ui.setMentionActive} hint="@ 引用画布任务 · ↑↓ 选择 · Enter 确认" /></div>}
    <div className={styles.contextRow}>
      {ui.context
        ? <span className={styles.contextChip} title={label}><AgentIcon name="canvas" /><span>{label}</span><button type="button" onClick={() => ui.setContext(false)} aria-label="移除页面上下文" title="不附带当前页面"><AgentIcon name="close" /></button></span>
        : <button type="button" className={styles.contextAdd} onClick={() => ui.setContext(true)}><AgentIcon name="plus" />附带当前页面</button>}
    </div>
    <AgentInput setEl={ui.setInputEl} value={ui.input} onChange={ui.setInput} onKey={ui.onKey} />
    <div className={styles.composerBar}>
      <div className={styles.modes} role="group" aria-label="助手模式">
        <button type="button" aria-pressed={ui.mode === 'ask'} onClick={() => ui.setMode('ask')} disabled={ui.busy}>问答</button>
        <button type="button" aria-pressed={ui.mode === 'operate'} onClick={() => ui.setMode('operate')} disabled={ui.busy || !ui.canOperate} title={readOnlyReason || '所有修改均需预览并确认'}>操作画布</button>
      </div>
      <span className={styles.modelPill} title={ui.modelTitle}>
        <span className={styles.modelName}>{ui.modelName || '选择模型'}</span>
        <AgentIcon name="chevron" />
        <TextModelSelect className={styles.modelSelect} value={ui.model} onChange={ui.setModel} disabled={ui.busy} label="助手模型" options={ui.modelOptions} placeholder="请选择文本模型" placeholderDisabled />
      </span>
      <span className={styles.spacer} />
      {ui.busy
        ? <button type="button" className={styles.stop} onClick={() => void ui.stop()} aria-label="停止" title="停止本轮"><AgentStopIcon /></button>
        : <button type="button" className={styles.send} onClick={() => void ui.send()} disabled={!ui.canSend} aria-label="发送" title="发送（Enter）"><AgentIcon name="send" /></button>}
    </div>
  </div>
}
