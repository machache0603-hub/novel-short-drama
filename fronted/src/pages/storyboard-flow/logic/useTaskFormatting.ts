import type { NodeView } from './types'
import type { FlowController } from './useStoryboardFlow'
import { formatTaskInput } from './formatTaskInput'

export function useTaskFormatting(node: NodeView, flow: FlowController) {
  function format() {
    if (node.inputLoading) return
    if (node.inputReadOnly || node.autoOutputFor) {
      for (const source of flow.resultTextSources(node.id)) {
        if (!source.disabled) flow.updateResultText(source.id, formatTaskInput(source.text))
      }
      void flow.saveResultText()
    } else flow.formatInputSentences()
  }
  return { format }
}
