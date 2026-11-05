import type { Route } from '../../../hooks/useHashRoute'

// Visible text, collapsed tooltips and accessible names share one source.
export const NAV_LABELS = {
  workbench: '编辑器',
  'storyboard-flow': '画布',
  presets: '锦囊',
  characters: '角色卡',
  assets: '资产库',
  docs: '使用文档',
  'api-access': '开放 API',
} satisfies Record<Exclude<Route, 'auth'>, string>
