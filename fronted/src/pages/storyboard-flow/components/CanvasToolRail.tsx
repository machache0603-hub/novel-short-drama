import type { FlowController } from '../logic/useStoryboardFlow'
import { FlowIcon } from './FlowIcons'
import styles from '../styles/canvasToolRail.module.css'
interface Props { flow: FlowController }
export default function CanvasToolRail({ flow }: Props) {
  return <nav className={styles.rail} aria-label="画布创建工具">
    <button aria-label="添加文本任务" title="文本任务" onClick={() => flow.addCanvasNode('work')}><span>T</span></button>
    <button aria-label="添加图片任务" title="图片" onClick={() => flow.addCanvasNode('image')}><FlowIcon name="image" /></button>
    <button aria-label="添加视频任务" title="视频" onClick={() => flow.addCanvasNode('video')}><FlowIcon name="shot" /></button>
    <button aria-label="上传素材到画布" title={flow.canvasImageUploading ? '素材上传中…' : '上传素材'} disabled={flow.canvasImageUploading} onClick={flow.openCanvasImageUpload}><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 13V3m-4 4 4-4 4 4M3 13v4h14v-4" /></svg></button>
    <span className={styles.separator} />
    <button aria-label="添加输入任务" title="输入" onClick={() => flow.addCanvasNode('input')}><FlowIcon name="input" /></button>
    <button aria-label="添加输出任务" title="输出" onClick={() => flow.addCanvasNode('output')}><FlowIcon name="output" /></button>
    <button aria-label="添加万能任务" title="万能任务" onClick={() => flow.addCanvasNode('universal')}><FlowIcon name="custom" /></button>
    <span className={styles.separator} />
    <button aria-label="打开画布记忆池" title="记忆池" aria-pressed={flow.sidebarOpen} onClick={flow.toggleSidebar}><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true"><ellipse cx="10" cy="4" rx="6" ry="2.5" /><path d="M4 4v12c0 3 12 3 12 0V4M4 10c0 3 12 3 12 0" /></svg></button>
  </nav>
}
