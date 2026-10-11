import type { NodeView } from './types'
import { useTaskInput } from './useTaskInput'
import { useTaskImagePaste } from './useTaskImagePaste'
import type { UploadTaskImages } from './useTaskImagePaste'

export function useTaskInputEditor(node: NodeView, onCommit: (id: string, value: string) => void, onUpload: UploadTaskImages) {
  const input = useTaskInput(node, onCommit)
  function onInserted(id: string, value: string) { input.update(value); onCommit(id, value) }
  const paste = useTaskImagePaste(node, onUpload, onInserted)
  return { ...input, ...paste }
}
