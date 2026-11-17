import StoryboardFlowEditor from './components/StoryboardFlowEditor'
import Agent from '../../components/Agent'
import Wallet from '../../components/Wallet'
import { useExampleAgent } from './logic/agent/useExampleAgent'
import ExampleCanvasPreview from './components/ExampleCanvasPreview'
import CanvasThemeToggle from './components/CanvasThemeToggle'
import CanvasMenu from './components/CanvasMenu'
import CanvasStart from './components/CanvasStart'
import type { Theme } from '../../hooks/useTheme'
import { useCanvasEntry } from './logic/useCanvasEntry'
import PageLoading from '../../components/PageLoading'
import styles from './styles/exampleCanvasPreview.module.css'

interface Props { userId?: number; theme: Theme; onToggleTheme: () => void }

export default function StoryboardFlowPage({ userId, theme, onToggleTheme }: Props) {
 const entry = useCanvasEntry(userId)
 const agent = useExampleAgent()
 if (entry.loading) return <PageLoading label="正在打开画布…" />
 if (entry.editor) return <StoryboardFlowEditor initialWorkflowId={entry.initialWorkflowId} userId={userId} theme={theme} onToggleTheme={onToggleTheme} onUnavailable={entry.onUnavailable} />
 // 没有示例画布：居中的开始页（新建 / 最近画布 / 我的画布菜单），不显示页头与右上角常驻按钮。
 if (!entry.example) return <>
  <CanvasStart used={entry.used} workflows={entry.workflows} canManage={entry.canManage} busy={entry.busy} error={entry.error} theme={theme} onToggleTheme={onToggleTheme} onCreate={name => void entry.newCanvas(name)} onSelect={entry.selectCanvas} onTrash={item => void entry.trashCanvas(item)} onList={entry.refreshCanvasList} onRestored={entry.restoredCanvas} onRetry={entry.retry} />
  <Agent registration={agent} />
 </>
 return <section className={styles.page}>
  <header className={styles.header}>
   <div><h1>{entry.example?.detail.workflow.name || '画布'}</h1><span>{entry.example ? '示例画布 · 仅供查看' : '开始你的创作'}</span></div>
   <div className={styles.actions}>
    <CanvasThemeToggle className={styles.themeSwitch} theme={theme} onToggleTheme={onToggleTheme} />
    <CanvasMenu currentId="" align="end" items={entry.workflows} canManage={entry.canManage} busy={entry.busy} onSelect={entry.selectCanvas} onCreate={name => void entry.newCanvas(name)} onTrash={item => void entry.trashCanvas(item)} onList={entry.refreshCanvasList} onRestored={entry.restoredCanvas}/>
   </div>
  </header>
  <p className={styles.notice}>{entry.used ? '打开“我的画布”新建画布，或从回收站恢复已有画布。' : '浏览管理员配置的示例。打开“我的画布”，点击“新建画布”开始创作。'}</p>
  {entry.error && <div className={styles.notice} role="alert">{entry.error}<button onClick={entry.retry}>重新加载</button></div>}
  <ExampleCanvasPreview example={entry.example} />
 <Wallet />
 <Agent registration={agent} /></section>
}
