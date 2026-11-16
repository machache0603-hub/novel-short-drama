import { useEffect, useRef, useState } from 'react'
import type { FlowController } from './useStoryboardFlow'
import type { Theme } from '../../../hooks/useTheme'
import { useWallet, displayMoney } from '../../../components/Wallet/logic/useWallet'
import { useMediaStorage } from '../../../components/MediaStorage/logic/useMediaStorage'
import { requestAgentOpen } from '../../../components/Agent/logic/agentEvents'
import { buildCanvasCommands, shortcutLabel, shortcutModifier } from './canvasCommands'
import { useStableEvent } from './useStableEvent'

// 其他模态窗口打开时不抢快捷键；命令窗口自身除外。
function blockingDialogOpen() {
  const modal = '[aria-modal="true"]:not([data-command-palette])'
  try { return !!document.querySelector(`${modal}, dialog:modal`) } catch { return !!document.querySelector(`${modal}, dialog[open]`) }
}

export type CanvasRunTone = 'idle' | 'running' | 'done' | 'failed'

// 画布四周的浮层：命令窗口、按需搜索、隐藏界面，以及余额与本地资源窗口。
// 右上角不再常驻按钮，全部操作经 Ctrl / ⌘ + K 打开的命令窗口执行。
export function useCanvasChrome(flow: FlowController, theme: Theme, onToggleTheme: () => void) {
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [search, setSearch] = useState({ open: false, token: 0 })
  const [uiHidden, setUiHidden] = useState(false)
  const wallet = useWallet()
  const media = useMediaStorage()
  const returnFocus = useRef<HTMLElement | null>(null)
  const mod = shortcutModifier(typeof navigator === 'undefined' ? '' : navigator.userAgent)

  function openPalette() {
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setRenaming(false)
    setPaletteOpen(true)
  }
  function closePalette(restoreFocus = true) {
    setPaletteOpen(false)
    setRenaming(false)
    const target = returnFocus.current
    returnFocus.current = null
    if (restoreFocus && target?.isConnected) target.focus()
  }
  function openSearch() {
    setPaletteOpen(false)
    setRenaming(false)
    setSearch(value => ({ open: true, token: value.token + 1 }))
  }
  function closeSearch() { setSearch(value => ({ ...value, open: false })) }
  function toggleUi() {
    const next = !uiHidden
    setUiHidden(next)
    flow.showToast(next ? `已隐藏界面，按 ${shortcutLabel(mod, '\\')} 恢复` : '已显示界面')
  }
  function finishRename(name: string) {
    const value = name.trim()
    if (value) flow.setWfName(value)
    closePalette()
  }

  const onKey = useStableEvent((event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.defaultPrevented) return
    const key = event.key.toLowerCase()
    if (key === 'k' && !event.shiftKey) {
      if (!paletteOpen && blockingDialogOpen()) return
      event.preventDefault()
      if (paletteOpen) closePalette()
      else openPalette()
    } else if (key === 'f' && !event.shiftKey) {
      if (blockingDialogOpen()) return
      event.preventDefault()
      openSearch()
    } else if (event.code === 'Backslash' || key === '\\') {
      event.preventDefault()
      toggleUi()
    }
  })
  // 捕获阶段监听：任务编辑器等内部按键处理不会吞掉这几个全局快捷键。
  useEffect(() => {
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onKey])

  const tools = flow.selectionTools
  const commands = buildCanvasCommands({
    mod, theme, uiHidden,
    readOnly: flow.statePreview,
    loaded: flow.loaded,
    hasNodes: flow.nodeViews.length > 0,
    selectionCount: flow.selectionCount,
    selection: { enabled: tools.enabled, mode: tools.mode, imageCount: tools.imageCount, mergeEnabled: !!tools.mergeEnabled, canMerge: !!tools.onMerge },
    canMergeImages: flow.canMergeImages && !flow.imageMerge.busy,
    hasVideoNodes: flow.hasVideoNodes,
    canManage: flow.canSetTaskDefaults,
    batchEnabled: flow.batch.enabled,
    uploadBusy: flow.canvasImageUploading || flow.canvasUploadBlocked,
    mediaStorage: media.visible,
    wallet: { amount: wallet.account ? displayMoney(wallet.account.available) : '—', alert: wallet.alert, syncError: wallet.syncError },
    actions: {
      search: openSearch,
      toggleSelect: tools.onToggle,
      arrange: flow.arrangeNodes,
      fit: flow.zoomReset,
      zoomIn: flow.zoomIn,
      zoomOut: flow.zoomOut,
      toggleTheme: onToggleTheme,
      toggleUi,
      group: flow.createGroup,
      merge: () => tools.onMerge?.(),
      mergeSameName: () => { void flow.imageMerge.openSameName() },
      compare: flow.compareVideos,
      batch: flow.openCanvasBatch,
      upload: flow.openCanvasImageUpload,
      addNode: kind => flow.addCanvasNode(kind),
      taskDefaults: flow.openTaskDefaults,
      doubao: flow.openBrowserVideo,
      canvasProtocol: flow.openCanvasVideo,
      rename: () => setRenaming(true),
      storage: () => { void media.show() },
      agent: requestAgentOpen,
      docs: () => { window.open('#/docs?topic=workflow', '_blank', 'noopener') },
      wallet: wallet.show,
    },
  })

  const runTone: CanvasRunTone = flow.runStatus === 'running' ? 'running' : flow.runStatus === 'done' ? 'done' : flow.runStatus === 'failed' ? 'failed' : 'idle'
  return {
    mod,
    paletteShortcut: shortcutLabel(mod, 'K'),
    palette: { open: paletteOpen, renaming, commands, name: flow.wfName, close: closePalette, finishRename, cancelRename: () => setRenaming(false) },
    openPalette,
    search: { open: search.open, token: search.token, close: closeSearch },
    uiHidden,
    wallet,
    media,
    runTone,
  }
}

export type CanvasChrome = ReturnType<typeof useCanvasChrome>
export type CanvasPaletteState = CanvasChrome['palette']
