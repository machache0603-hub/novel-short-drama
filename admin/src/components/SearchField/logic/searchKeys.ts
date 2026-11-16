import type { KeyboardEvent } from 'react'

// 不在表单中的搜索框：回车直接触发查询，避免依赖外层 form。
export function enterHandler(onEnter?: () => void) {
  return (event: KeyboardEvent<HTMLInputElement>) => {
    if (!onEnter || event.key !== 'Enter') return
    event.preventDefault()
    onEnter()
  }
}
