import type { NodeView } from '../logic/types'
import { useTaskInputEditor } from '../logic/useTaskInputEditor'
import type { UploadTaskImages } from '../logic/useTaskImagePaste'
import styles from '../styles/taskInputEditor.module.css'

interface Props { node: NodeView; onCommit: (id: string, input: string) => void; onUpload: UploadTaskImages }

export default function TaskInputEditor({ node, onCommit, onUpload }: Props) {
  const input = useTaskInputEditor(node, onCommit, onUpload)
  return (
    <section className={styles.section} aria-label="任务输入">
      <div className={styles.heading}><h3>输入</h3><span>{input.value.length} 字</span></div>
      <textarea className={styles.editor} aria-label="任务输入内容" value={input.value} readOnly={node.inputReadOnly} disabled={node.inputLoading} placeholder={node.inputLoading ? '加载中…' : node.inputReadOnly ? '' : '输入内容，支持直接粘贴图片…'} data-autofocus onChange={(event) => input.update(event.target.value)} onBlur={input.commit} onPaste={input.onPaste} />
      {input.pastingImages && <p className={styles.pasteStatus} role="status">正在上传粘贴的图片…</p>}
      {input.pasteError && <p className={styles.pasteError} role="alert">{input.pasteError}</p>}
    </section>
  )
}
