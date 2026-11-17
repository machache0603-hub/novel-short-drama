import { useRef, useState } from 'react'
import { getAgentThreadBilling, type AgentModel, type AgentThread, type AgentThreadBilling } from '../../../api/agent'
import { billingRows, billingSummary, reportTemplate } from './billingReport'
import { useCopyText } from './useCopyText'

// 对话费用明细：只在用户打开时读取一次服务器诊断（只读）；切换对话或关闭后迟到的响应丢弃。
export function useThreadBilling(thread: AgentThread | null, models: AgentModel[]) {
  const [open, setOpen] = useState(false)
  const [report, setReport] = useState<AgentThreadBilling | null>(null)
  const [error, setError] = useState('')
  const generation = useRef(0)
  const copy = useCopyText()
  async function show() {
    if (!thread) return
    const current = ++generation.current, id = thread.id
    setOpen(true); setReport(null); setError('')
    try {
      const value = await getAgentThreadBilling(id)
      if (current === generation.current) setReport(value)
    } catch (e) {
      if (current === generation.current) setError(e instanceof Error ? e.message : '读取费用明细失败')
    }
  }
  function hide() { generation.current++; setOpen(false) }
  const visible = open && !!thread && (!report || report.threadId === thread.id)
  return {
    open: visible,
    loading: visible && !report && !error,
    error,
    summary: report ? billingSummary(report) : [],
    rows: report ? billingRows(report, models) : [],
    issues: report?.issues ?? [],
    untracked: report?.untrackedCalls ?? 0,
    copied: copy.copied,
    show: () => void show(),
    hide,
    copyTemplate: () => { if (report && thread) void copy.copy(reportTemplate(report, thread, models)) },
  }
}
export type ThreadBilling = ReturnType<typeof useThreadBilling>
