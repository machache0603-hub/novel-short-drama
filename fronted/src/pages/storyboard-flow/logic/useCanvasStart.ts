import { useState, type FormEvent } from 'react'
import type { ApiWfListItem } from '../../../api/workflow'

/** 开始页最多直接列出的画布数；更多画布与回收站在“我的画布”菜单中。 */
export const START_RECENT_LIMIT = 6

interface Options { used: boolean; workflows: ApiWfListItem[]; busy: boolean; onCreate: (name: string) => void }

// 没有示例画布时的开始页：标题与说明随“是否已有画布”变化，填写名称后直接新建画布。
export function useCanvasStart({ used, workflows, busy, onCreate }: Options) {
  const [name, setName] = useState('')
  const hasCanvases = workflows.length > 0
  const title = hasCanvases ? '继续你的创作' : '开始你的第一张画布'
  const description = hasCanvases ? '选择一张画布继续，或新建一张画布。'
    : used ? '暂无可打开的画布，请新建画布。'
      : '管理员尚未发布示例画布。新建一张画布，开始你的创作。'
  function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    onCreate(name.trim() || '未命名画布')
  }
  return { name, setName, submit, title, description, recent: workflows.slice(0, START_RECENT_LIMIT), more: Math.max(0, workflows.length - START_RECENT_LIMIT) }
}
