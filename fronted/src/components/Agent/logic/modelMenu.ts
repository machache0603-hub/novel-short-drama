import type { AgentModel } from '../../../api/agent'
import { modelPrice } from './types'

// 输入区的模型上拉菜单：按“网站模型 / 我的模型”分组，模型较多时可搜索名称、引用或价格。
// 我的模型在“设置 → 我的模型”中维护，保存后出现在这里；代看时不提供管理入口。
export interface ModelMenuItem { ref: string; name: string; price: string; tags: string[]; detail: string }
export interface ModelMenuGroup { key: 'site' | 'user'; label: string; items: ModelMenuItem[]; empty: string }
export interface ModelMenuView { groups: ModelMenuGroup[]; searchable: boolean; noMatch: boolean; count: number; hidden: number }

/** 超过这个数量时，展开全部后在菜单顶部显示搜索框。 */
export const MODEL_SEARCH_MIN = 7
/** 菜单默认只列出这么多个模型（当前模型总会列出），其余点“更多模型”展开。 */
export const MODEL_MENU_COLLAPSED = 5

function menuItem(model: AgentModel): ModelMenuItem {
  return { ref: model.ref, name: model.name, price: modelPrice(model), tags: model.capabilities.tools ? [] : ['仅问答'], detail: model.priceDescription?.detail ?? '' }
}

export function modelMenuView(models: readonly AgentModel[], query: string, canManage: boolean, expanded = false, current = ''): ModelMenuView {
  const q = query.trim().toLowerCase()
  const site = models.filter(model => model.source !== 'user'), user = models.filter(model => model.source === 'user')
  // 收起时按“网站模型 → 我的模型”的顺序取前几个，当前模型不在其中时替换最后一个，保证当前选择可见。
  let shown: Set<string> | null = null
  if (!expanded && !q && models.length > MODEL_MENU_COLLAPSED) {
    const pick = [...site, ...user].slice(0, MODEL_MENU_COLLAPSED).map(model => model.ref)
    if (current && !pick.includes(current) && models.some(model => model.ref === current)) pick[MODEL_MENU_COLLAPSED - 1] = current
    shown = new Set(pick)
  }
  const match = (model: AgentModel) => (!shown || shown.has(model.ref)) && (!q || [model.name, model.ref, modelPrice(model)].some(text => text.toLowerCase().includes(q)))
  const groups: ModelMenuGroup[] = [
    { key: 'site' as const, label: '网站模型', items: site.filter(match).map(menuItem), empty: '' },
    { key: 'user' as const, label: '我的模型', items: user.filter(match).map(menuItem), empty: !user.length && canManage && !q ? '还没有自己的模型，可在设置中添加 API 地址和 Key。' : '' },
  ].filter(group => group.items.length > 0 || group.empty)
  return { groups, searchable: expanded && models.length >= MODEL_SEARCH_MIN, noMatch: !!q && groups.every(group => !group.items.length), count: models.length, hidden: shown ? models.length - shown.size : 0 }
}
