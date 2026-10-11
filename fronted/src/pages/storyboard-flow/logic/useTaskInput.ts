import { useEffect, useState } from 'react'
import { useStableEvent } from './useStableEvent'
import type { NodeView } from './types'

// 共用输入草稿；按节点权限编辑，保存/切换/运行前提交本块内容。
export function useTaskInput(node: Pick<NodeView, 'id' | 'inputReadOnly' | 'inputLoading' | 'inputContent'>, onCommit: (id: string, input: string) => void) {
  const [draft, setDraft] = useState('')
  const [dirty, setDirty] = useState(false)
  function update(value: string) {
    if (node.inputReadOnly || (node.inputLoading && !dirty)) return
    setDraft(value)
    setDirty(true)
  }
  const commit = useStableEvent(() => {
    // 草稿已来自完整输入；后续上游轮询不能阻止保存本块编辑。
    if (!dirty || node.inputReadOnly) return
    onCommit(node.id, draft)
    setDirty(false)
  })
  const beforeUnload = useStableEvent((event: BeforeUnloadEvent) => { if (dirty && !node.inputReadOnly) event.preventDefault() })
  useEffect(() => {
    document.addEventListener('flowflushdrafts', commit)
    window.addEventListener('beforeunload', beforeUnload)
    return () => { document.removeEventListener('flowflushdrafts', commit); window.removeEventListener('beforeunload', beforeUnload) }
  }, [commit, beforeUnload])
  return { value: dirty && !node.inputReadOnly ? draft : node.inputContent, dirty, update, commit, discard: () => setDirty(false) }
}
