import { useState } from 'react'
import type { NodeView } from './types'

interface NodeSettingsEditorOptions {
  node: NodeView
  onInputCommit: (id: string, value: string) => void
  onInputReset: (id: string) => void
  onPromptCommit: (id: string, value: string) => void
}

// 大文本先留在编辑面板本地,离开字段时才回写整张工作流。
// 这样输入上万字的上游产出时,每个按键不会让画布与所有任务卡重新渲染。
// 展示值按「脏标记」派生:本地没有未提交的编辑时直接跟随节点数据,
// 保证经其他入口(任务指令弹窗、AI 润色、输入弹窗)的修改能实时同步进面板。
export function useNodeSettingsPanel({
  node,
  onInputCommit,
  onInputReset,
  onPromptCommit,
}: NodeSettingsEditorOptions) {
  const [inputDraft, setInputDraft] = useState('')
  const [inputDirty, setInputDirty] = useState(false)
  const [promptDraft, setPromptDraft] = useState('')
  const [promptDirty, setPromptDirty] = useState(false)

  function updateInputDraft(value: string) {
    setInputDraft(value)
    setInputDirty(true)
  }

  function commitInput() {
    if (!inputDirty) return
    onInputCommit(node.id, inputDraft)
    setInputDirty(false)
  }

  function resetInput() {
    onInputReset(node.id)
    setInputDirty(false)
  }

  // 一键去除空行:删掉当前输入里只含空白的行,并立即提交为本任务输入
  function stripBlankLines() {
    const current = inputDirty ? inputDraft : node.inputContent
    const stripped = current
      .split('\n')
      .filter((line) => line.trim() !== '')
      .join('\n')
    if (stripped === current) return
    onInputCommit(node.id, stripped)
    setInputDirty(false)
  }

  function updatePromptDraft(value: string) {
    setPromptDraft(value)
    setPromptDirty(true)
  }

  function commitPrompt() {
    if (promptDirty && promptDraft !== node.instr) onPromptCommit(node.id, promptDraft)
    setPromptDirty(false)
  }

  return {
    inputDraft: inputDirty ? inputDraft : node.inputContent,
    inputMode: inputDirty ? 'override' : node.inputMode,
    promptDraft: promptDirty ? promptDraft : node.instr,
    updateInputDraft,
    commitInput,
    resetInput,
    stripBlankLines,
    updatePromptDraft,
    commitPrompt,
  }
}
