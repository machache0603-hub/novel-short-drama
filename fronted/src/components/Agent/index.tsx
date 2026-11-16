import { useAgentSession } from './logic/useAgentSession'
import { EXAMPLES, toolLabel, type AgentRegistration } from './logic/types'
import AgentText from './components/AgentText'
import { AgentSurface, AgentMessages, AgentInput } from './components/AgentSurface'
import ReferenceMentionMenu from '../ReferenceMentionMenu'
import TextModelSelect from '../TextModelSelect'
import styles from './styles/agent.module.css'

interface Props { registration: AgentRegistration }
export default function Agent({ registration }: Props) {
  const ui = useAgentSession(registration)
  return <div className={styles.root} data-agent-docked={ui.opened && ui.docked}>
    {!ui.launcherHidden && <button className={`${styles.launcher} ${registration.raised ? styles.raised : ''} ${ui.busy ? styles.busy : ''}`} onClick={ui.toggle} aria-label="智能助手（Ctrl+J）" title="智能助手（Ctrl+J）" aria-expanded={ui.opened}>✦{ui.pendingConfirmation && <span className={styles.dot} />}</button>}
    {ui.opened && <AgentSurface setEl={ui.setPanel} onKey={ui.onPanelKey} className={`${styles.panel} ${ui.docked ? styles.docked : ''}`}>
      {!ui.docked && <button className={styles.resize} onPointerDown={ui.resize} aria-label="调整助手面板大小" title="拖动调整大小" />}
      <header className={styles.header}><strong>✦ 智能助手</strong><div className={styles.actions}>
        <button onClick={() => void ui.history()} disabled={ui.busy} title="对话历史">历史</button><button onClick={ui.reset} disabled={ui.busy} title="新对话">＋</button>
        <button onClick={() => ui.setDocked(!ui.docked)} title={ui.docked ? '浮动面板' : '右侧停靠'}>{ui.docked ? '浮动' : '停靠'}</button><div data-agent-menu className={styles.more}><button onClick={()=>ui.setMenuOpen(!ui.menuOpen)} aria-label="助手更多选项" aria-expanded={ui.menuOpen}>⋯</button>{ui.menuOpen&&<div className={styles.moreMenu}><button onClick={ui.launcherHidden?ui.showLauncher:ui.hideLauncher}>{ui.launcherHidden?'显示悬浮按钮':'隐藏悬浮按钮'}</button><small>隐藏后仍可用 Ctrl / ⌘ + J 打开</small></div>}</div><button onClick={ui.close} aria-label="收起助手">—</button>
      </div></header>
      <TextModelSelect className={styles.models} value={ui.model} onChange={ui.setModel} disabled={ui.busy} label="助手模型" options={ui.modelOptions} placeholder="请选择文本模型" placeholderDisabled />
      {ui.context && <div className={styles.context}><span>{registration.label}</span><button onClick={() => ui.setContext(false)} aria-label="移除页面上下文">×</button></div>}
      <AgentMessages setEl={ui.setMessages} className={styles.messages} busy={ui.busy}>
        {ui.threads ? <div className={styles.history}><button onClick={ui.reset}>返回新对话</button>{ui.threads.map(thread => <div key={thread.id}><button onClick={() => void ui.openThread(thread.id)}>{thread.title}</button><button onClick={() => void ui.removeThread(thread.id)} aria-label={`删除对话 ${thread.title}`}>删除</button></div>)}</div> : <>
          {!ui.thread?.messages.length && !ui.busy && <div className={styles.empty}><span>让创作更从容</span><p>询问使用方法、了解任务结构，或预览画布修改。</p>{EXAMPLES.map(example => <button key={example} onClick={() => ui.setInput(example)}>{example}<span>↗</span></button>)}</div>}
          {ui.visibleMessages.map(message => <article className={`${styles.message} ${message.role === 'user' ? styles.user : ''}`} key={message.id}><small>{message.role === 'user' ? '你' : '智能助手'}</small><AgentText text={message.content} />{message.calls?.map(call => <small key={call.id}>工具 · {toolLabel(call.name)}</small>)}{message.status === 'interrupted' && <small>本轮已中断，不会自动重发</small>}</article>)}
          {ui.answer && <article className={styles.message}><small>智能助手 · 回答中</small><AgentText text={ui.answer} /></article>}
          {ui.cards.map(card => <div className={styles.tool} key={card.call.id}><strong>{card.preview ? '操作预览' : toolLabel(card.call.name)}</strong><small>{card.status === 'expired' ? '已中断，未执行的操作已作废' : card.status === 'applied' ? '已应用' : card.status === 'cancelled' ? '已取消' : card.status === 'undone' ? '已撤销' : card.status === 'done' ? '已完成' : card.preview ? '等待确认' : '正在读取…'}</small>
            {card.preview?.lines.map((line, index) => <p key={index}>{line}</p>)}
            {card.status === 'preview' && <div className={styles.actions}><button onClick={() => void ui.decide(card.call.id, true)}>{card.secondConfirm ? `确认删除 ${card.preview?.destructiveCount} 个任务并应用` : '应用'}</button><button onClick={() => void ui.decide(card.call.id, false)}>取消</button></div>}
            {card.status === 'applied' && card.undoId && <button onClick={() => ui.undo(card.call.id)}>撤销</button>}
          </div>)}
          {ui.busy && !ui.answer && <p className={styles.status}>{ui.pendingConfirmation?'等待你确认操作':'正在思考与处理…'}</p>}
        </>}
      </AgentMessages>
      {ui.error && <div className={styles.error} role="alert">{ui.error}{!ui.busy && <button onClick={() => void ui.send('请继续上一轮未完成的问题，先核对已有结果，不重复已应用的操作。')}>继续</button>}</div>}
      <div className={styles.modes}><button aria-pressed={ui.mode === 'ask'} onClick={() => ui.setMode('ask')} disabled={ui.busy}>问答</button><button aria-pressed={ui.mode === 'operate'} onClick={() => ui.setMode('operate')} disabled={ui.busy || !ui.canOperate} title={registration.readOnlyReason || '所有修改均需预览并确认'}>操作画布</button></div>
      {registration.readOnlyReason && <small className={styles.notice}>{registration.readOnlyReason}</small>}
      <div className={styles.composer}>
        {ui.mentions.length > 0 && <ReferenceMentionMenu inline items={ui.mentionItems} active={ui.mentionActive % ui.mentions.length} onPick={ui.pickMention} onHover={ui.setMentionActive} hint="@ 引用画布任务 · ↑↓ 选择 · Enter 确认" />}
        <AgentInput setEl={ui.setInputEl} value={ui.input} onChange={ui.setInput} onKey={ui.onKey} />
        {ui.busy ? <button onClick={() => void ui.stop()}>停止</button> : <button onClick={() => void ui.send()} disabled={!ui.canSend}>发送 ↑</button>}
      </div>
      <footer className={styles.footer}>{ui.costLabel}<span>{ui.noBalance ? '余额不足' : 'Enter 发送 · Shift+Enter 换行'}</span></footer>
    </AgentSurface>}
  </div>
}
