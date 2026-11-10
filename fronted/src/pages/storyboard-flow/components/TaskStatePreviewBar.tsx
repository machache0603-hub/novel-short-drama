import type { FlowController } from '../logic/useStoryboardFlow'
import type { Theme } from '../../../hooks/useTheme'
import { previewSectionChoices } from '../logic/taskStatePreview'
import FlowSelect from './FlowSelect'
import CanvasMenu from './CanvasMenu'
import CanvasThemeToggle from './CanvasThemeToggle'
import styles from '../styles/taskStatePreview.module.css'

interface Props { flow: FlowController; theme: Theme; onToggleTheme: () => void }
export default function TaskStatePreviewBar({ flow, theme, onToggleTheme }: Props) {
  return <header className={styles.bar} aria-label="任务块样式测试">
    <div className={styles.workflow}><CanvasMenu currentId={flow.wfId} name={flow.wfName} items={flow.wfList} canManage={false} onSelect={flow.onWfSelect} onCreate={name => void flow.createNewWorkflow(name)} onTrash={flow.trashCanvas} onList={flow.refreshCanvasList} onRestored={flow.restoredCanvas} /></div>
    <div className={styles.description}><strong>样式测试 · {flow.nodeViews.length} 个示例</strong><span>展示数据 · 不执行生成、不计费</span></div>
    <div className={styles.sections}><FlowSelect kind="workflow" aria-label="测试分区" value={flow.previewSection} options={previewSectionChoices} onChange={flow.focusPreviewSection} /></div>
    <button className={styles.overview} onClick={flow.zoomReset}>全部概览</button>
    <CanvasThemeToggle theme={theme} onToggleTheme={onToggleTheme} />
  </header>
}
