// 画布命令窗口（Ctrl / ⌘ + K）的命令表。只描述“有哪些操作、当前能否执行”，
// 具体动作由 useCanvasChrome 传入，便于单独测试筛选与可用状态。

export type CanvasCommandIcon =
  | 'search' | 'select' | 'arrange' | 'fit' | 'zoomIn' | 'zoomOut' | 'theme' | 'hide'
  | 'group' | 'merge' | 'compare' | 'batch' | 'upload' | 'text' | 'image' | 'video'
  | 'template' | 'account' | 'link' | 'rename' | 'storage' | 'agent' | 'docs' | 'wallet'

export interface CanvasCommand {
  id: string
  group: string
  label: string
  icon: CanvasCommandIcon
  /** 右侧说明：快捷键、金额或状态。 */
  hint?: string
  keywords?: string
  disabled?: boolean
  tone?: 'warn'
  /** 选中后保持窗口打开（例如切换到重命名输入）。 */
  stay?: boolean
  run: () => void
}

export interface CanvasCommandSource {
  mod: string
  theme: 'light' | 'dark'
  uiHidden: boolean
  readOnly: boolean
  loaded: boolean
  hasNodes: boolean
  selectionCount: number
  selection: { enabled: boolean; mode: boolean; imageCount: number; mergeEnabled: boolean; canMerge: boolean }
  canMergeImages: boolean
  hasVideoNodes: boolean
  canManage: boolean
  batchEnabled: boolean
  uploadBusy: boolean
  mediaStorage: boolean
  wallet: { amount: string; alert: '' | 'empty' | 'review'; syncError: boolean }
  actions: {
    search: () => void
    toggleSelect: () => void
    arrange: () => void
    fit: () => void
    zoomIn: () => void
    zoomOut: () => void
    toggleTheme: () => void
    toggleUi: () => void
    group: () => void
    merge: () => void
    mergeSameName: () => void
    compare: () => void
    batch: () => void
    upload: () => void
    addNode: (kind: 'work' | 'image' | 'video') => void
    taskDefaults: () => void
    doubao: () => void
    canvasProtocol: () => void
    rename: () => void
    storage: () => void
    agent: () => void
    docs: () => void
    wallet: () => void
  }
}

export const COMMAND_GROUPS = ['视图', '任务', '生成设置', '画布与账户'] as const

export function shortcutModifier(platform: string) {
  return /Mac|iPhone|iPad|iPod/i.test(platform) ? '⌘' : 'Ctrl'
}

export function shortcutLabel(mod: string, key: string) {
  return mod === '⌘' ? `⌘${key}` : `${mod} ${key}`
}

function walletHint(wallet: CanvasCommandSource['wallet']) {
  if (wallet.alert === 'empty') return `${wallet.amount} · 余额不足`
  if (wallet.alert === 'review') return `${wallet.amount} · 有待核对账单`
  if (wallet.syncError) return `${wallet.amount} · 同步失败`
  return wallet.amount
}

export function buildCanvasCommands(source: CanvasCommandSource): CanvasCommand[] {
  const { actions: act, mod, readOnly } = source
  const editable = !readOnly
  const list: (CanvasCommand | false)[] = [
    { id: 'search', group: '视图', label: '搜索任务', icon: 'search', hint: shortcutLabel(mod, 'F'), keywords: '查找 名称 提示词 正文 search find', run: act.search },
    editable && { id: 'select', group: '视图', label: source.selection.mode ? '退出框选' : '框选任务', icon: 'select', hint: `按住 ${mod} 拖动`, keywords: '框选 多选 选择 marquee', disabled: !source.selection.enabled, run: act.toggleSelect },
    editable && { id: 'arrange', group: '视图', label: '整理任务块', icon: 'arrange', keywords: '整理 排列 布局 arrange', disabled: !source.loaded || !source.hasNodes, run: act.arrange },
    { id: 'fit', group: '视图', label: '显示全部任务', icon: 'fit', keywords: '居中 概览 适应 全部 fit', run: act.fit },
    { id: 'zoom-in', group: '视图', label: '放大画布', icon: 'zoomIn', keywords: '缩放 放大 zoom', run: act.zoomIn },
    { id: 'zoom-out', group: '视图', label: '缩小画布', icon: 'zoomOut', keywords: '缩放 缩小 zoom', run: act.zoomOut },
    { id: 'theme', group: '视图', label: source.theme === 'dark' ? '切换到浅色模式' : '切换到暗色模式', icon: 'theme', keywords: '主题 外观 暗色 浅色 夜间 日间 深色 theme', run: act.toggleTheme },
    { id: 'ui', group: '视图', label: source.uiHidden ? '显示界面' : '隐藏界面', icon: 'hide', hint: shortcutLabel(mod, '\\'), keywords: '专注 隐藏 工具栏 界面 全屏 focus', run: act.toggleUi },
    editable && { id: 'add-text', group: '任务', label: '新建文本任务', icon: 'text', keywords: '新建 添加 文本 文字 text', disabled: !source.loaded, run: () => act.addNode('work') },
    editable && { id: 'add-image', group: '任务', label: '新建图片任务', icon: 'image', keywords: '新建 添加 图片 生图 image', disabled: !source.loaded, run: () => act.addNode('image') },
    editable && { id: 'add-video', group: '任务', label: '新建视频任务', icon: 'video', keywords: '新建 添加 视频 video', disabled: !source.loaded, run: () => act.addNode('video') },
    editable && source.batchEnabled && { id: 'batch', group: '任务', label: '批量视频任务…', icon: 'batch', keywords: '新建 批量 多个 视频 batch', run: act.batch },
    editable && { id: 'upload', group: '任务', label: '上传素材', icon: 'upload', keywords: '上传 图片 视频 音频 素材 upload', disabled: !source.loaded || source.uploadBusy, run: act.upload },
    editable && { id: 'group', group: '任务', label: source.selectionCount ? `创建分组（已选 ${source.selectionCount} 个）` : '创建分组', icon: 'group', hint: source.selectionCount ? '' : `先按住 ${mod} 选择任务`, keywords: '分组 编组 group', disabled: !source.selectionCount, run: act.group },
    editable && source.selection.imageCount > 1 && source.selection.canMerge && { id: 'merge', group: '任务', label: `合并为多个版本（${source.selection.imageCount} 张图片）…`, icon: 'merge', keywords: '合并 版本 图片 merge', disabled: !source.selection.mergeEnabled, run: act.merge },
    editable && { id: 'merge-same', group: '任务', label: '整理同名图片…', icon: 'merge', keywords: '同名 合并 图片 版本', disabled: !source.canMergeImages, run: act.mergeSameName },
    { id: 'compare', group: '任务', label: '版本对比', icon: 'compare', keywords: '视频 版本 对比 compare', disabled: !source.hasVideoNodes, run: act.compare },
    { id: 'task-defaults', group: '生成设置', label: '模板设置', icon: 'template', keywords: '模板 默认 新建任务 预设 template', disabled: !source.canManage, run: act.taskDefaults },
    { id: 'doubao', group: '生成设置', label: '豆包个人账号', icon: 'account', keywords: '豆包 账号 原生 插件 seedance', disabled: !source.canManage, run: act.doubao },
    { id: 'canvas-protocol', group: '生成设置', label: '画布协议连接', icon: 'link', keywords: '画布协议 连接 exe 桥接 免登 seedance', disabled: !source.canManage, run: act.canvasProtocol },
    editable && source.canManage && { id: 'rename', group: '画布与账户', label: '重命名画布…', icon: 'rename', keywords: '名称 改名 工作流名称 rename', disabled: !source.loaded, stay: true, run: act.rename },
    source.mediaStorage && { id: 'storage', group: '画布与账户', label: '本地资源', icon: 'storage', keywords: '缓存 本地 文件 预览 storage', run: act.storage },
    { id: 'agent', group: '画布与账户', label: '智能助手', icon: 'agent', hint: shortcutLabel(mod, 'J'), keywords: '助手 ai 问答 agent', run: act.agent },
    { id: 'docs', group: '画布与账户', label: '使用文档', icon: 'docs', keywords: '帮助 文档 教程 help docs', run: act.docs },
    { id: 'wallet', group: '画布与账户', label: '我的余额', icon: 'wallet', hint: walletHint(source.wallet), keywords: '余额 充值 兑换码 钱包 消费 流水 wallet', tone: source.wallet.alert || source.wallet.syncError ? 'warn' : undefined, run: act.wallet },
  ]
  return list.filter((item): item is CanvasCommand => !!item)
}

/** 按空格分词，所有词都命中标签、分组或关键词才保留；保持原有分组顺序。 */
export function filterCanvasCommands(commands: CanvasCommand[], query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!terms.length) return commands
  return commands.filter(command => {
    const text = `${command.label} ${command.group} ${command.keywords ?? ''}`.toLowerCase()
    return terms.every(term => text.includes(term))
  })
}

/** 键盘移动选中项：跳过不可用的命令，首尾循环。 */
export function nextCommandIndex(commands: CanvasCommand[], current: number, step: 1 | -1) {
  const total = commands.length
  if (!total) return -1
  for (let offset = 1; offset <= total; offset++) {
    const index = (((current + step * offset) % total) + total) % total
    if (!commands[index].disabled) return index
  }
  return -1
}

export function firstEnabledCommand(commands: CanvasCommand[]) {
  return commands.findIndex(command => !command.disabled)
}
