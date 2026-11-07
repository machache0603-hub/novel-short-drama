import StoryboardFlowEditor from './components/StoryboardFlowEditor'
import ExampleCanvasPreview from './components/ExampleCanvasPreview'
import CanvasThemeToggle from './components/CanvasThemeToggle'
import type { Theme } from '../../hooks/useTheme'
import { useCanvasEntry } from './logic/useCanvasEntry'
import PageLoading from '../../components/PageLoading'
import styles from './styles/exampleCanvasPreview.module.css'

interface Props { userId?: number; theme: Theme; onToggleTheme: () => void }

export default function StoryboardFlowPage({ userId, theme, onToggleTheme }: Props) {
 const entry = useCanvasEntry(userId)
 if (entry.loading) return <PageLoading label="正在打开画布…" />
 if (entry.editor) return <StoryboardFlowEditor initialWorkflowId={entry.initialWorkflowId} userId={userId} theme={theme} onToggleTheme={onToggleTheme} onUnavailable={entry.onUnavailable} />
 return <section className={styles.page}>
  <header className={styles.header}>
   <div><h1>{entry.example?.detail.workflow.name || '画布'}</h1><span>{entry.example ? '示例画布 · 仅供查看' : '开始你的创作'}</span></div>
   <div className={styles.actions}>
    <CanvasThemeToggle className={styles.themeSwitch} theme={theme} onToggleTheme={onToggleTheme} />
    <select aria-label="切换到我的画布" value="" disabled={entry.busy || !entry.workflows.length} onChange={e => entry.selectCanvas(e.target.value)}><option value="">我的画布</option>{entry.workflows.map(workflow => <option key={workflow.id} value={workflow.id}>{workflow.name}</option>)}</select>
    <button disabled={entry.busy} onClick={() => void entry.newCanvas()}>{entry.busy ? '正在新建…' : '新建画布'}</button>
   </div>
  </header>
  <p className={styles.notice}>{entry.used ? '上次打开的画布已不可用，点击“新建画布”继续创作。' : '浏览管理员配置的示例。点击“新建画布”开始自己的创作。'}</p>
  {entry.error && <div className={styles.notice} role="alert">{entry.error}<button onClick={entry.retry}>重新加载</button></div>}
  {entry.example ? <ExampleCanvasPreview example={entry.example} /> : <div className={styles.loading}>{entry.used ? '暂无可打开的画布，请新建画布。' : '管理员尚未发布示例画布。你可以新建画布，或打开自己的已有画布。'}</div>}
 </section>
}
