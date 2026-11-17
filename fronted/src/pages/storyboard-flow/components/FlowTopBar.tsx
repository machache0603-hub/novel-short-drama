import type { FlowController } from '../logic/useStoryboardFlow'
import type { CanvasChrome } from '../logic/useCanvasChrome'
import CanvasMenu from './CanvasMenu'
import styles from '../styles/topBar.module.css'

interface FlowTopBarProps { flow: FlowController; chrome: CanvasChrome }

// 左上角浮动条：画布切换、运行状态与保存失败提醒。余额与全部操作在 Ctrl/⌘+K 命令窗口，条上不放余额提醒和快捷键提示；
// 只有触屏（无键盘）设备显示一个“全部操作”图标按钮，否则无法打开命令窗口。
// 右上角不放任何常驻按钮，避免遮挡任务块。
export default function FlowTopBar({ flow, chrome }: FlowTopBarProps) {
  return <header className={styles.bar} aria-label="画布顶部工具栏" data-save-failed={!!flow.unsavedReason} data-canvas-chrome="true">
    <div className={styles.canvasMenu}><CanvasMenu currentId={flow.wfId} name={flow.wfName} items={flow.wfList} canManage={flow.canSetTaskDefaults} busy={flow.canvasMenuBusy || flow.canvasLeave.phase !== 'idle'} onSelect={flow.onWfSelect} onCreate={name => void flow.createNewWorkflow(name)} onTrash={flow.trashCanvas} onList={flow.refreshCanvasList} onRestored={flow.restoredCanvas} /></div>
    <span className={styles.state} data-tone={chrome.runTone} title={flow.wfStateText}><i className={styles.dot} aria-hidden="true" /><span className={styles.stateText}>{flow.wfStateText}</span></span>
    {flow.unsavedReason && <button type="button" className={styles.unsaved} title={flow.unsavedReason} aria-label={`未保存：${flow.unsavedReason}`} onClick={flow.revealSaveFailure}>未保存</button>}
    <button type="button" className={styles.touchCommand} onClick={chrome.openPalette} aria-label="打开画布操作" title="全部操作"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 10h.01M10 10h.01M15 10h.01" /></svg></button>
  </header>
}
