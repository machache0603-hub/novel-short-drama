import { useState, type KeyboardEvent, type MouseEvent } from 'react'
import { COMMAND_GROUPS, filterCanvasCommands, firstEnabledCommand, nextCommandIndex, type CanvasCommand } from './canvasCommands'
import type { CanvasPaletteState } from './useCanvasChrome'

export interface CommandSection { group: string; items: { command: CanvasCommand; index: number }[] }

// 命令窗口：输入筛选、↑↓ 选择、Enter 执行；“重命名画布”在同一窗口内切换为名称输入。
export function useCommandPalette(ui: CanvasPaletteState) {
  const [query, setQueryValue] = useState('')
  const [active, setActive] = useState(-1)
  const [draft, setDraft] = useState<string | null>(null)
  const results = filterCanvasCommands(ui.commands, query)
  const current = active >= 0 && active < results.length && !results[active].disabled ? active : firstEnabledCommand(results)
  const sections: CommandSection[] = COMMAND_GROUPS.map(group => ({
    group,
    items: results.flatMap((command, index) => command.group === group ? [{ command, index }] : []),
  })).filter(section => section.items.length > 0)
  const renameValue = draft ?? ui.name

  const optionId = (index: number) => `canvas-command-${results[index]?.id ?? index}`
  function setQuery(value: string) { setQueryValue(value); setActive(-1) }
  function run(index: number) {
    const command = results[index]
    if (!command || command.disabled) return
    if (!command.stay) ui.close(false)
    command.run()
  }
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (ui.renaming) {
      if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); ui.finishRename(renameValue) }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setDraft(null); ui.cancelRename() }
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault(); event.stopPropagation()
      const next = event.key === 'Home' ? firstEnabledCommand(results) : event.key === 'End' ? nextCommandIndex(results, 0, -1) : nextCommandIndex(results, current, event.key === 'ArrowDown' ? 1 : -1)
      setActive(next)
      // 选项已在列表中，只移动高亮；滚动到可见区域。
      if (next >= 0) document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' })
    } else if (event.key === 'Enter') {
      event.preventDefault(); event.stopPropagation()
      run(current)
    } else if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation()
      if (query) setQuery('')
      else ui.close()
    }
  }
  // 窗口外点击关闭；内部点击不冒泡到画布。
  function onBackdrop(event: MouseEvent<HTMLDivElement>) { if (event.target === event.currentTarget) ui.close() }
  function onEscapeKey(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== 'Escape') return
    event.preventDefault(); event.stopPropagation()
    ui.close()
  }
  return {
    query, setQuery, sections, current, total: results.length, run, setActive, onKeyDown, onBackdrop, onEscapeKey,
    renaming: ui.renaming, renameValue, setRenameValue: setDraft, optionId,
  }
}
