import type { FlowController } from '../logic/useStoryboardFlow'
import { IconArrange, IconPlay, IconSave, IconStop } from './FlowIcons'
import CanvasToolbarMenu from './CanvasToolbarMenu'
import FlowSelect from './FlowSelect'
import styles from '../styles/topBar.module.css'
interface FlowTopBarProps { flow: FlowController }
export default function FlowTopBar({ flow }: FlowTopBarProps) {
  return <header className={styles.bar} aria-label="画布顶部工具栏">
    <div className={styles.wfSel}><FlowSelect aria-label="切换工作流" kind="workflow" value={flow.wfId} options={flow.workflowChoices} onChange={flow.onWfSelect} /></div>
    <span className={styles.state}>{flow.wfStateText}</span><span className={styles.flex} />
    <div className={styles.actionGroup}>
      <button className={styles.iconBtn} title="撤销 (Ctrl / ⌘ + Z)" aria-label="撤销编辑" disabled={!flow.canUndo} onClick={flow.undoEdit}>↶</button>
      <button className={styles.iconBtn} title="重做 (Ctrl / ⌘ + Shift + Z)" aria-label="重做编辑" disabled={!flow.canRedo} onClick={flow.redoEdit}>↷</button>
      <button className={styles.iconBtn} aria-label="显示底部面板" title="日志与历史" aria-pressed={flow.drawerVisible} onClick={flow.toggleDrawerVisible}>◷</button>
      <button className={styles.iconBtn} aria-label="保存工作流" title="保存" disabled={flow.saving} onClick={flow.onSave}><IconSave /></button>
      <CanvasToolbarMenu>
        <label>工作流名称<input className={styles.name} value={flow.wfName} aria-label="工作流名称" onChange={e => flow.setWfName(e.target.value)} /></label>
        <button disabled={!flow.loaded || !flow.nodeViews.length} onClick={flow.arrangeNodes}><IconArrange />整理</button>
        <button disabled={!flow.hasVideoNodes} onClick={flow.compareVideos}>版本对比</button>
        <button disabled={!flow.loaded} onClick={flow.openRunCheck}>检查工作流</button>
        <button aria-pressed={flow.sidebarOpen} onClick={flow.toggleSidebar}>共享记忆池</button>
        <div className={styles.deleteActions} role="group" aria-label="删除工作流操作" onKeyDown={flow.onDeleteActionsKeyDown}><button className={styles.deleteBtn} aria-label={flow.delArmed ? '确认删除当前工作流' : '删除当前工作流'} onClick={flow.deleteWorkflowClick}>{flow.delArmed ? '确认删除工作流' : '删除工作流'}</button>{flow.delArmed && <button aria-label="取消删除工作流" onClick={flow.onCancelDeleteWorkflow}>取消</button>}</div>
      </CanvasToolbarMenu>
    </div>
    {flow.runStatus === 'running' ? <button className={styles.btn} onClick={flow.onStop}><IconStop />停止</button> : <button className={`${styles.btn} ${styles.primary}`} onClick={flow.onRun}><IconPlay />运行工作流</button>}
  </header>
}
