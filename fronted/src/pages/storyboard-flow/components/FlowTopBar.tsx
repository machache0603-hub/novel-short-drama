import type { FlowController } from '../logic/useStoryboardFlow'
import type { CanvasChrome } from '../logic/useCanvasChrome'
import CanvasMenu from './CanvasMenu'
import styles from '../styles/topBar.module.css'

interface FlowTopBarProps { flow: FlowController; chrome: CanvasChrome }

// 左上角浮动条：画布切换、运行状态、保存失败与余额提醒，以及命令窗口入口。
// 右上角不放任何常驻按钮，避免遮挡任务块。
export default function FlowTopBar({ flow, chrome }: FlowTopBarProps) {
  return <header className={styles.bar} aria-label="画布顶部工具栏" data-save-failed={!!flow.unsavedReason} data-canvas-chrome="true">
    <div className={styles.canvasMenu}><CanvasMenu currentId={flow.wfId} name={flow.wfName} items={flow.wfList} canManage={flow.canSetTaskDefaults} busy={flow.canvasMenuBusy || flow.canvasLeave.phase !== 'idle'} onSelect={flow.onWfSelect} onCreate={name => void flow.createNewWorkflow(name)} onTrash={flow.trashCanvas} onList={flow.refreshCanvasList} onRestored={flow.restoredCanvas} /></div>
    <span className={styles.state} data-tone={chrome.runTone} title={flow.wfStateText}><i className={styles.dot} aria-hidden="true" /><span className={styles.stateText}>{flow.wfStateText}</span></span>
    {flow.unsavedReason && <button type="button" className={styles.unsaved} title={flow.unsavedReason} aria-label={`未保存：${flow.unsavedReason}`} onClick={flow.revealSaveFailure}>未保存</button>}
    {chrome.wallet.alert && <button type="button" className={styles.walletAlert} onClick={chrome.wallet.show} title="打开我的余额">{chrome.wallet.alert === 'empty' ? '余额不足' : '账单待核对'}</button>}
    <button type="button" className={styles.command} onClick={chrome.openPalette} aria-label={`打开画布操作（${chrome.paletteShortcut}）`} title={`全部操作 · ${chrome.paletteShortcut}`}><kbd>{chrome.paletteShortcut}</kbd></button>
  </header>
}
