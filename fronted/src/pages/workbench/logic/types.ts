// workbench 页面的公共类型定义。

export type SourceKind = 'local' | 'server' | 'remote'

export interface TreeNode {
  type: 'file' | 'dir'
  name: string
  path: string
  children?: TreeNode[]
}

export interface Snippet {
  before: string
  match: string
  after: string
}

export interface SearchHit {
  path: string
  name: string
  snippets: Snippet[]
}

export interface Tab {
  source: SourceKind
  path: string
  name: string
  dirty: boolean
}

export interface TabId {
  source: SourceKind
  path: string
}

export interface OutlineItem {
  level: number
  text: string
  index: number // 在全文顶层段落中的序号，虚拟化文档也可精确定位
  kind: 'heading' | 'custom'
}

export interface CtxMenuState {
  x: number
  y: number
  node: TreeNode
}

export interface DialogButton {
  label: string
  kind: 'normal' | 'primary' | 'danger'
  action?: () => void
}

export interface DialogState {
  title: string
  body: string
  buttons: DialogButton[]
}

export interface RestoreState {
  source: SourceKind
  path: string
  name: string
}

export type SaveState = 'saved' | 'editing' | 'saving'
export type SideView = 'files' | 'search'
