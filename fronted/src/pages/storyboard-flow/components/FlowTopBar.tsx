import type { FlowController } from '../logic/useStoryboardFlow'
import type { Theme } from '../../../hooks/useTheme'
import { IconArrange, IconStop } from './FlowIcons'
import CanvasToolbarMenu from './CanvasToolbarMenu'
import CanvasThemeToggle from './CanvasThemeToggle'
import CanvasMenu from './CanvasMenu'
import MediaStorage from '../../../components/MediaStorage'
import styles from '../styles/topBar.module.css'
interface FlowTopBarProps { flow: FlowController; theme: Theme; onToggleTheme: () => void }
export default function FlowTopBar({ flow, theme, onToggleTheme }: FlowTopBarProps) {
  return <header className={styles.bar} aria-label="画布顶部工具栏" data-save-failed={!!flow.unsavedReason}>
    <div className={styles.wfSel}><CanvasMenu currentId={flow.wfId} name={flow.wfName} items={flow.wfList} canManage={flow.canSetTaskDefaults} busy={flow.canvasMenuBusy || flow.canvasLeave.phase !== 'idle'} onSelect={flow.onWfSelect} onCreate={name => void flow.createNewWorkflow(name)} onTrash={flow.trashCanvas} onList={flow.refreshCanvasList} onRestored={flow.restoredCanvas} /></div>
    <span className={styles.state}>{flow.wfStateText}</span><span className={styles.flex} />
    {flow.batch.enabled&&<button className={styles.btn} onClick={flow.batch.open} title={flow.batch.summary||'批量创建、导入提示词和生成视频'}>批量任务{flow.batch.locked?' · 处理中':''}</button>}
    {flow.unsavedReason && <button type="button" className={styles.unsaved} title={flow.unsavedReason} aria-label={`未保存：${flow.unsavedReason}`} onClick={flow.revealSaveFailure}>未保存</button>}
    <CanvasThemeToggle className={styles.themeSwitch} theme={theme} onToggleTheme={onToggleTheme} />
    <div className={styles.actionGroup}>
      <CanvasToolbarMenu>
        <label>工作流名称<input className={styles.name} value={flow.wfName} aria-label="工作流名称" onChange={e => flow.setWfName(e.target.value)} /></label>
        <button disabled={!flow.loaded || !flow.nodeViews.length} onClick={flow.arrangeNodes}><IconArrange />整理</button>
        <button disabled={!flow.canSetTaskDefaults} onClick={flow.openTaskDefaults}>模板设置</button>
        <button disabled={!flow.canSetTaskDefaults} onClick={flow.openBrowserVideo}>豆包个人账号</button>
        <button disabled={!flow.hasVideoNodes} onClick={flow.compareVideos}>版本对比</button>
        <MediaStorage />
      </CanvasToolbarMenu>
    </div>
    {flow.runStatus === 'running' && <button className={styles.btn} onClick={flow.onStop}><IconStop />停止</button>}
  </header>
}
